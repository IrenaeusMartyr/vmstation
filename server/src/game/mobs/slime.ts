// Slimes, ported from modules/mob/living/simple_animal/slime (slime.dm, life.dm, powers.dm, subtypes.dm,
// death.dm). Babies grow by feeding, evolve into adults, and adults split into four babies that may mutate
// into the next colour. Their AI hunts when hungry or angry, latches on and feeds, obeys friends who feed it
// plasma, sleeps in BZ and freezes in the cold. Xenobiology machines and extracts are in research/xenobiology.ts.
import { CARDINALS, dirTo } from "@vmstation/shared";
import { SimpleAnimal } from "./simple";
import { Living } from "./living";
import { Carbon, Human } from "./human";
import { Mob, Stat, Intent } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { airOf } from "../atmos/air";
import { doSparks } from "../effects/effects";
import { pick, prob, rand } from "../util";
import { Reagents } from "../reagents/holder";
import { log, LogCategory } from "../../log";
import { SSblackbox, FeedbackType } from "../blackbox";

export const SLIME_EVOLUTION_THRESHOLD = 10;
const FRIENDSHIP = { FOLLOW: 3, STOPEAT: 5, STOPEAT_NOANGRY: 7, STOPCHASE: 4, STOPCHASE_NOANGRY: 6, STAY: 3, ATTACK: 8 };
export const SLIME_COLOURS = ["rainbow", "grey", "purple", "metal", "orange", "blue", "dark blue", "dark purple", "yellow", "silver", "pink", "red",
  "gold", "green", "adamantine", "oil", "light pink", "bluespace", "cerulean", "sepia", "black", "pyrite"];

/** subtypes.dm mutation_table(): the four colours a split can turn into */
export function mutationTable(colour: string): string[] {
  const t: Record<string, string[]> = {
    grey: ["orange", "metal", "blue", "purple"],
    purple: ["dark purple", "dark blue", "green", "green"], metal: ["silver", "yellow", "gold", "gold"],
    orange: ["dark purple", "yellow", "red", "red"], blue: ["dark blue", "silver", "pink", "pink"],
    "dark blue": ["purple", "blue", "cerulean", "cerulean"], "dark purple": ["purple", "orange", "sepia", "sepia"],
    yellow: ["metal", "orange", "bluespace", "bluespace"], silver: ["metal", "blue", "pyrite", "pyrite"],
    pink: ["pink", "pink", "light pink", "light pink"], red: ["red", "red", "oil", "oil"],
    gold: ["gold", "gold", "adamantine", "adamantine"], green: ["green", "green", "black", "black"],
  };
  return t[colour] ?? [colour, colour, colour, colour];
}

export class Slime extends SimpleAnimal {
  /** UnarmedAttack(): attack_slime() */
  override unarmedAttack(A: Atom, _proximity: boolean) {
    A.attackSlime(this);
  }
  /** attack_hulk(): a punch that disciplines it */
  override attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    if (user.intent === Intent.Harm) {
      this.disciplineSlime(user);
      return super.attackHulk(user, doesAttackAnimation);
    }
    return false;
  }
  override type = "/mob/living/simple_animal/slime";
  isAdult = false;
  docile = false;
  cores = 1;
  mutationChance = 30;
  powerlevel = 0;
  amountGrown = 0;
  number = 0;
  target: Living | null = null;
  leader: Mob | null = null;
  attacked = 0;
  rabid = false;
  holdingStill = 0;
  targetPatience = 0;
  friends = new Map<Mob, number>();
  speechBuffer: [Mob, string] | null = null;
  mood = "";
  mutatorUsed = false;
  forceStasis = false;
  colour = "grey";
  nutrition = 700;
  /** create_reagents(100): slimes metabolise what they're injected with */
  reagents = new Reagents(100, this);
  atkcool = false;
  tempstun = false;
  discipline = 0;
  sstun = 0;
  /** what slime_extract this slime leaves (coretype) */
  get coretype() {
    return `/obj/item/slime_extract/${this.colour.replace(/ /g, "")}`;
  }

  override initialize() {
    super.initialize();
    // the typetree may say which colour a subtype starts as (/mob/living/simple_animal/slime/random etc.)
    if (this.isType("/mob/living/simple_animal/slime/random")) {
      this.colour = pick(SLIME_COLOURS);
      this.isAdult = prob(50);
    }
    if (this.isType("/mob/living/simple_animal/slime/pet")) this.docile = true;
    this.maxHealth = this.isAdult ? 200 : 150;
    this.health = this.maxHealth;
    this.atmosRequirements = null; // atmos_requirements are all 0
    this.faction = ["slime", "neutral"];
    this.setColour(this.colour);
    this.grantActions();
  }

  // ---- looks ----
  setColour(c: string) {
    this.colour = c;
    this.updateName();
    this.regenerateIcons();
  }
  updateName() {
    if (!this.number || /\w+ (baby|adult) slime \(\d+\)/.test(this.name) || this.name.endsWith("slime")) {
      this.number ||= rand(1, 1000);
      this.name = this.realName = `${this.colour} ${this.isAdult ? "adult" : "baby"} slime (${this.number})`;
    }
  }
  /** the face: aslime-<mood> */
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.mood && this.stat === Stat.Conscious) o.push({ icon: "icons/mob/slimes", state: `aslime-${this.mood}`, layer: 0.1 });
    return o;
  }

  regenerateIcons() {
    const base = `${this.colour} ${this.isAdult ? "adult" : "baby"} slime`;
    this.iconLiving = base;
    this.iconDead = `${base} dead`;
    this.iconState = this.stat === Stat.Dead ? this.iconDead : base;
    this.updateIcon();
  }

  // ---- nutrition thresholds (life.dm get_*_nutrition) ----
  maxNutrition() { return this.isAdult ? 1200 : 1000; }
  growNutrition() { return this.isAdult ? 1000 : 800; }
  hungerNutrition() { return this.isAdult ? 600 : 500; }
  starveNutrition() { return this.isAdult ? 300 : 200; }

  addNutrition(n: number) {
    this.nutrition = Math.min(this.nutrition + n, this.maxNutrition());
    if (this.nutrition >= this.growNutrition()) {
      if (this.powerlevel < 10 && prob(30 - this.powerlevel * 2)) this.powerlevel++;
    } else if (this.nutrition >= this.hungerNutrition() + 100) {
      if (this.powerlevel < 5 && prob(25 - this.powerlevel * 5)) this.powerlevel++;
    }
  }

  // ---- slimes heal from burns and take less from weapons ----
  override adjustFireLoss(amount: number, update = true) {
    return super.adjustFireLoss(-Math.abs(amount), update);
  }

  // ---- life ----
  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed || this.stat === Stat.Dead) return;
    this.handleSlimeEnvironment();
    if (this.buckledTo) this.handleFeeding();
    if (this.stat === Stat.Conscious) {
      this.handleNutrition();
      if (this.destroyed) return;
      for (const r of [...this.reagents.list]) this.reagents.remove(r.type, 0.5 * 0.2 * this.reagents.list.length);
      this.handleTargets();
      if (!this.client) {
        this.handleMood();
        this.handleSpeech();
      }
      if (prob(30)) this.adjustBruteLoss(-1);
    }
  }

  handleSlimeEnvironment() {
    const t = this.getTurf();
    const air = airOf(t);
    if (!air) return;
    // adjust_body_temperature: move toward the room, faster when far off
    const diff = Math.abs(this.bodytemperature - air.temperature);
    const change = diff > 50 ? diff / 5 : diff / 10;
    this.bodytemperature += this.bodytemperature < air.temperature ? Math.min(change, air.temperature - this.bodytemperature) : -Math.min(change, this.bodytemperature - air.temperature);
    const T0C = 273.15;
    if (this.bodytemperature < T0C + 5) {
      if (this.bodytemperature <= T0C - 40) this.tempstun = true;
      if (this.bodytemperature <= T0C - 50) this.adjustBruteLoss(this.bodytemperature <= 50 ? 200 : Math.round(Math.sqrt(this.bodytemperature)) * 2);
    } else this.tempstun = false;
    // BZ stasis: 5% BZ (or force_stasis) knocks a slime out until the air clears
    const total = air.totalMoles();
    const bz = total > 0 ? air.get("bz") / total : 0;
    const stasis = (bz >= 0.05 && this.bodytemperature < T0C + 100) || this.forceStasis;
    if (this.stat === Stat.Conscious && stasis) {
      this.toChat("<span class='danger'>Nerve gas in the air has put you in stasis!</span>");
      this.stat = Stat.Unconscious;
      this.powerlevel = 0;
      this.rabid = false;
      this.regenerateIcons();
    } else if (this.stat === Stat.Unconscious && !stasis && this.health > 0) {
      this.toChat("<span class='notice'>You wake up from the stasis.</span>");
      this.stat = Stat.Conscious;
      this.regenerateIcons();
    }
  }

  override updateStat() {
    if (this.stat === Stat.Unconscious && this.health > 0) return;
    super.updateStat();
  }

  handleFeeding() {
    const m = this.buckledTo;
    if (!(m instanceof Living)) return;
    if (this.stat) return this.feedstop(true);
    if (m.stat === Stat.Dead) {
      if (!this.client) {
        const assailant = (m as Living & { lastAssailant?: Mob }).lastAssailant;
        if (!this.rabid && !this.attacked && assailant && assailant !== m && prob(50)) this.friends.set(assailant, (this.friends.get(assailant) ?? 0) + 1);
      } else this.toChat("<i>This subject does not have a strong enough life energy anymore...</i>");
      if (m.client && m instanceof Human && prob(85)) this.rabid = true; // finishing off a person makes a slime go rabid
      return this.feedstop();
    }
    if (m instanceof Carbon) {
      m.adjustCloneLoss(rand(2, 4));
      m.adjustToxLoss(rand(1, 2));
      if (prob(10) && m.client) {
        m.toChat(`<span class='userdanger'>${pick(["You can feel your body becoming weak!", "You feel like you're about to die!", "You feel every part of your body screaming in agony!",
          "A low, rolling pain passes through your body!", "Your body feels as if it's falling apart!", "You feel extremely weak!", "A sharp, deep pain bathes every inch of your body!"])}</span>`);
      }
    } else if (m instanceof SimpleAnimal) {
      const before = m.cloneLoss + m.toxLoss;
      m.adjustCloneLoss(rand(2, 4));
      m.adjustToxLoss(rand(1, 2));
      if (m.cloneLoss + m.toxLoss <= before) return this.feedstop(false, false);
    } else return this.feedstop(false, false);
    this.addNutrition(rand(7, 15));
    this.adjustBruteLoss(-3);
  }

  handleNutrition() {
    if (this.docile) {
      this.nutrition = 700;
      return;
    }
    if (prob(15)) this.nutrition -= 1 + (this.isAdult ? 1 : 0);
    if (this.nutrition <= 0) {
      this.nutrition = 0;
      if (prob(75)) this.adjustBruteLoss(rand(0, 5));
    } else if (this.nutrition >= this.growNutrition() && this.amountGrown < SLIME_EVOLUTION_THRESHOLD) {
      this.nutrition -= 20;
      this.amountGrown++;
    }
    if (this.amountGrown >= SLIME_EVOLUTION_THRESHOLD && !this.buckledTo && !this.target && !this.client) {
      if (this.isAdult) this.reproduce();
      else this.evolve();
    }
  }

  hunger(): 0 | 1 | 2 {
    if (this.nutrition < this.starveNutrition()) return 2;
    if ((this.nutrition < this.growNutrition() && prob(25)) || this.nutrition < this.hungerNutrition()) return 1;
    return 0;
  }

  override canMove() {
    return this.stat === Stat.Conscious && !this.tempstun && this.sstun <= world.time && !this.buckledTo;
  }

  handleTargets() {
    if (this.attacked > 50) this.attacked = 50;
    if (this.attacked > 0) this.attacked--;
    if (this.discipline > 0) {
      if (this.discipline >= 5 && this.rabid && prob(60)) this.rabid = false;
      if (prob(10)) this.discipline--;
    }
    if (this.client || !this.canMove()) return;
    if (this.target) {
      this.targetPatience--;
      if (this.targetPatience <= 0 || this.sstun > world.time || this.discipline || this.attacked || this.docile) {
        this.targetPatience = 0;
        this.target = null;
      }
    }
    const hungry = this.hunger();
    if (hungry === 2 && this.friends.size && prob(1)) {
      const nofriend = pick([...this.friends.keys()]);
      this.friends.set(nofriend, (this.friends.get(nofriend) ?? 0) - 1);
    }
    if (!this.target && ((this.willHunt() && hungry) || this.attacked || this.rabid)) {
      const targets: Living[] = [];
      for (const l of world.mobsInView(this, 7)) {
        if (!(l instanceof Living) || l === this || l instanceof Slime || l.stat === Stat.Dead) continue;
        if ((this.friends.get(l) ?? 0) > 0) continue;
        if (l instanceof SimpleAnimal && l.faction.some((f) => f !== "neutral" && this.faction.includes(f))) continue;
        if (l.isType("/mob/living/silicon") && !(this.rabid || this.attacked)) continue;
        if (l.buckledMobs.some((b) => b instanceof Slime)) continue;
        targets.push(l);
      }
      if (targets.length) {
        if (this.attacked || this.rabid || hungry === 2) this.target = targets[0];
        else {
          for (const c of targets) {
            if (!(c instanceof Carbon)) continue;
            if (!this.discipline && prob(5) && (c instanceof Human || c.isType("/mob/living/carbon/alien/humanoid"))) { this.target = c; break; }
            if (c.isType("/mob/living/carbon/alien/larva") || c.isType("/mob/living/carbon/monkey")) { this.target = c; break; }
          }
        }
      }
      if (this.target) this.targetPatience = rand(5, 7) + (this.isAdult ? 3 : 0);
    }
    if (!this.target) {
      // wandering, or following orders
      if (this.leader) {
        if (this.holdingStill) this.holdingStill = Math.max(this.holdingStill - 1, 0);
        else if (this.canMove() && this.loc?.isTurf()) this.stepTo(this.leader);
      } else if (hungry) {
        if (this.holdingStill) this.holdingStill = Math.max(this.holdingStill - hungry, 0);
        else if (prob(50)) this.step(pick(CARDINALS));
      } else if (this.holdingStill) this.holdingStill = Math.max(this.holdingStill - 1, 0);
      else if (this.docile && this.pulledBy) this.holdingStill = 10;
      else if (prob(33)) this.step(pick(CARDINALS));
    } else if (!this.aiproc) void this.aiProcess();
  }

  /** handle_automated_movement(): its wandering is in handle_targets() */
  override handleAutomatedMovement() {
    return undefined;
  }
  /** handle_automated_speech(): its talking is in handle_speech() */
  override handleAutomatedSpeech() {}

  /** will_hunt(): slimes in stasis or docile ones don't */
  willHunt() {
    return !this.docile;
  }


  /** AIproc: the AI loop is running */
  private aiproc = false;
  /**
   * AIprocess(): the master AI loop, chasing the target and latching on as fast as a player slime could, for as long
   * as it's been attacked, is hungry or rabid, or is feeding
   */
  async aiProcess() {
    if (this.aiproc || this.stat || this.client) return;
    const hungry = this.hunger();
    this.aiproc = true;
    while (this.aiproc && (this.stat as Stat) !== Stat.Dead && (this.attacked || hungry || this.rabid || this.buckledTo)) {
      // Also covers buckling
      if (!this.canMove()) break;
      const t = this.target;
      if (!t || this.client) break;
      if (t.health <= -70 || t.stat === Stat.Dead) {
        this.target = null;
        this.aiproc = false;
        break;
      }
      if (t.buckledMobs.some((b) => b instanceof Slime)) {
        this.target = null;
        this.aiproc = false;
        break;
      }
      if (world.mobsInView(this, 1).includes(t)) {
        // If they're not able to be fed upon, ignore them
        if (!this.canFeedOn(t, true)) {
          if (!this.atkcool && t.adjacent(this)) this.attackTarget(t);
          else if (!this.atkcool) this.coolAttack();
          break;
        }
        if (!(t as Living).lying && prob(80)) {
          if (t.client && t.health >= 20) {
            if (!this.atkcool && t.adjacent(this)) this.attackTarget(t);
            else if (!this.atkcool) this.coolAttack();
          } else if (!this.atkcool && t.adjacent(this)) this.feedOn(t);
        } else if (!this.atkcool && t.adjacent(this)) this.feedOn(t);
      } else if (world.mobsInView(this, 7).includes(t)) {
        // Approaching a target it can see but isn't next to
        if (!t.adjacent(this)) this.stepTo(t);
      } else {
        this.target = null;
        this.aiproc = false;
        break;
      }
      // About as fast as a player slime can go
      const sleeptime = Math.max(this.movementDelay(), 1);
      await new Promise<void>((r) => this.addTimer(r, sleeptime + 2));
    }
    this.aiproc = false;
  }
  /** Atkcool for 4.5 seconds */
  private coolAttack() {
    this.atkcool = true;
    this.addTimer(() => (this.atkcool = false), 45);
  }

  attackTarget(t: Living) {
    this.coolAttack();
    slimeAttack(this, t);
  }

  // ---- feeding (powers.dm) ----
  canFeedOn(m: Living, silent = false) {
    const say = (msg: string) => { if (!silent) this.toChat(msg); return false; };
    if (!this.adjacent(m)) return false;
    if (this.buckledTo) { this.feedstop(); return false; }
    if (m.isType("/mob/living/silicon")) return false;
    if (m instanceof Slime) return say("<span class='warning'><i>I can't latch onto another slime...</i></span>");
    if (this.docile) return say("<span class='notice'><i>I'm not hungry anymore...</i></span>");
    if (this.stat) return say("<span class='warning'><i>I must be conscious to do this...</i></span>");
    if (m.stat === Stat.Dead) return say("<span class='warning'><i>This subject does not have a strong enough life energy...</i></span>");
    if (m.buckledMobs.some((b) => b instanceof Slime)) return say("<span class='warning'><i>Another slime is already feeding on this subject...</i></span>");
    return true;
  }

  feedOn(m: Living) {
    const t = m.getTurf();
    if (!t) return;
    for (const b of [...m.buckledMobs]) { (b as Living).buckledTo = null; m.buckledMobs.splice(m.buckledMobs.indexOf(b), 1); }
    this.forceMove(t);
    this.buckledTo = m;
    m.buckledMobs.push(this);
    this.layer = m.layer + 0.01;
    m.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} has latched onto ${escapeHtml(m.name)}!</span>`, `<span class='userdanger'>${escapeHtml(this.name)} has latched onto you!</span>`);
    log(LogCategory.Attack, `${this.name} started feeding on ${m.ckey ?? ""}/${m.name}`);
  }

  feedstop(silent = false, living = true) {
    const b = this.buckledTo;
    if (!b) return;
    if (!living) this.toChat(`<span class='warning'>${pick(["This subject is incompatible", "This subject does not have life energy", "This subject is empty", "I am not satisified", "I can not feed from this subject", "I do not feel nourished", "This subject is not food"])}!</span>`);
    if (!silent) this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} has let go of ${escapeHtml(b.name)}!</span>`, "<span class='notice'><i>I stopped feeding.</i></span>");
    this.layer = 4;
    b.buckledMobs.splice(b.buckledMobs.indexOf(this), 1);
    this.buckledTo = null;
  }

  evolve() {
    if (this.stat) return this.toChat("<i>I must be conscious to do this...</i>");
    if (this.isAdult) return this.toChat("<i>I have already evolved...</i>");
    if (this.amountGrown < SLIME_EVOLUTION_THRESHOLD) return this.toChat("<i>I am not ready to evolve yet...</i>");
    this.isAdult = true;
    this.maxHealth = 200;
    this.amountGrown = 0;
    this.updateName();
    this.name = this.realName = `${this.colour} adult slime (${this.number})`;
    this.regenerateIcons();
    this.grantActions();
  }

  /** Reproduce(): split into four babies, each might mutate */
  reproduce() {
    if (this.stat) return this.toChat("<i>I must be conscious to do this...</i>");
    if (!this.isAdult) return this.toChat("<i>I am not old enough to reproduce yet...</i>");
    if (this.amountGrown < SLIME_EVOLUTION_THRESHOLD) return this.toChat("<i>I am not ready to reproduce yet...</i>");
    const t = this.getTurf();
    if (!t) return;
    const babies: Slime[] = [];
    const newNutrition = Math.round(this.nutrition * 0.9);
    const newPower = Math.round(this.powerlevel / 4);
    const table = mutationTable(this.colour);
    for (let i = 1; i <= 4; i++) {
      const colour = this.mutationChance >= 100 ? "rainbow" : prob(this.mutationChance) ? table[rand(0, 3)] : this.colour;
      const m = world.spawn<Slime>("/mob/living/simple_animal/slime", t, { colour });
      if (this.client) m.nutrition = newNutrition;
      m.powerlevel = newPower;
      if (i !== 1) m.step(pick(CARDINALS));
      m.friends = new Map(this.friends);
      m.mutationChance = Math.min(100, Math.max(0, this.mutationChance + rand(-5, 5)));
      SSblackbox.recordFeedback(FeedbackType.Tally, "slime_babies_born", 1, m.colour);
      babies.push(m);
    }
    const heir = pick(babies);
    heir.intent = Intent.Harm;
    this.mind?.transferTo(heir);
    this.qdel();
  }

  // ---- actions: Feed, Evolve, Reproduce ----
  grantActions() {
    this.actions = this.actions.filter((a) => !a.id.startsWith("slime_"));
    const icon = "icons/mob/actions/actions_slime";
    this.actions.push({ id: "slime_feed", name: "Feed", icon, state: "slimeeat", bg: "bg_alien", use: () => {
      const near = world.mobsInView(this, 1).filter((m): m is Living => m instanceof Living && m !== this && this.adjacent(m));
      const m = near.find((x) => this.canFeedOn(x, true));
      if (this.buckledTo) this.feedstop();
      else if (m) this.feedOn(m);
      else this.toChat("<span class='warning'>There is nothing here you can feed on.</span>");
    } });
    if (this.isAdult) this.actions.push({ id: "slime_reproduce", name: "Reproduce", icon, state: "slimesplit", bg: "bg_alien", use: () => this.reproduce() });
    else this.actions.push({ id: "slime_evolve", name: "Evolve", icon, state: "slimegrow", bg: "bg_alien", use: () => this.evolve() });
    this.updateHud();
  }

  // ---- mood and chatter (life.dm handle_mood / handle_speech) ----
  handleMood() {
    let m = "";
    if (this.rabid || this.attacked) m = "angry";
    else if (this.docile) m = ":3";
    else if (this.target) m = "mischievous";
    if (!m) {
      if (this.discipline && prob(25)) m = "pout";
      else if (prob(1)) m = pick(["sad", ":3", "pout"]);
    }
    if (["sad", ":3", "pout"].includes(this.mood) && !m && prob(75)) m = this.mood;
    if (m !== this.mood) {
      this.mood = m;
      this.regenerateIcons();
    }
  }

  /** Hear(): a friend talked near us (not over the radio): remember the last thing they said (speech_buffer) */
  heardSpeech(speaker: Atom, text: string, _language: string | null, radioFreq = 0) {
    if (speaker !== this && !radioFreq && !this.stat) {
      if (speaker instanceof Mob && this.friends.has(speaker)) this.speechBuffer = [speaker, text.toLowerCase()];
    }
  }

  handleSpeech() {
    let toSay = "";
    const f = (m: Mob | null) => (m ? this.friends.get(m) ?? 0 : 0);
    // The typetree's speech_buffer = list() arrives as an empty array, so check there's really something in it
    if (this.speechBuffer?.length === 2) {
      const [who, phrase] = this.speechBuffer;
      this.speechBuffer = null;
      if (phrase.includes(String(this.number)) || phrase.includes("slimes")) {
        if (phrase.includes("hello") || phrase.includes("hi")) toSay = pick(["Hello...", "Hi..."]);
        else if (phrase.includes("follow")) {
          if (this.leader) {
            if (this.leader === who) toSay = pick(["Yes...", "Lead...", "Follow..."]);
            else if (f(who) > f(this.leader)) { this.leader = who; toSay = `Yes... I follow ${who.name}...`; }
            else toSay = `No... I follow ${this.leader.name}...`;
          } else if (f(who) >= FRIENDSHIP.FOLLOW) { this.leader = who; toSay = "I follow..."; }
          else toSay = pick(["No...", "I no follow..."]);
        } else if (phrase.includes("stop")) {
          if (this.buckledTo) {
            if (f(who) >= FRIENDSHIP.STOPEAT) {
              this.feedstop();
              this.target = null;
              if (f(who) < FRIENDSHIP.STOPEAT_NOANGRY) { this.friends.set(who, f(who) - 1); toSay = "Grrr..."; } else toSay = "Fine...";
            }
          } else if (this.target) {
            if (f(who) >= FRIENDSHIP.STOPCHASE) {
              this.target = null;
              if (f(who) < FRIENDSHIP.STOPCHASE_NOANGRY) { this.friends.set(who, f(who) - 1); toSay = "Grrr..."; } else toSay = "Fine...";
            }
          } else if (this.leader) {
            if (this.leader === who) { toSay = "Yes... I stay..."; this.leader = null; }
            else if (f(who) > f(this.leader)) { this.leader = null; toSay = "Yes... I stop..."; }
            else toSay = "No... keep follow...";
          }
        } else if (phrase.includes("stay")) {
          if (this.leader) {
            if (this.leader === who) { this.holdingStill = f(who) * 10; toSay = "Yes... stay..."; }
            else if (f(who) > f(this.leader)) { this.holdingStill = (f(who) - f(this.leader)) * 10; toSay = "Yes... stay..."; }
            else toSay = "No... keep follow...";
          } else if (f(who) >= FRIENDSHIP.STAY) { this.holdingStill = f(who) * 10; toSay = "Yes... stay..."; }
          else toSay = "No... won't stay...";
        } else if (phrase.includes("attack")) {
          // AIprocess(): wakes the target AI, or this wouldn't work
          if (this.rabid && prob(20) && who instanceof Living) { this.target = who; void this.aiProcess(); toSay = "ATTACK!?!?"; }
          else if (f(who) >= FRIENDSHIP.ATTACK) {
            for (const l of world.mobsInView(this, 7)) {
              if (!(l instanceof Living) || l === this || l === who || !phrase.includes(l.name.toLowerCase())) continue;
              if (l instanceof Slime) { toSay = `NO... ${l.name} slime friend`; this.friends.set(who, f(who) - 1); }
              else if (f(l) < 1) { this.target = l; void this.aiProcess(); toSay = `Ok... I attack ${l.name}`; }
              else { toSay = `No... like ${l.name} ...`; this.friends.set(who, f(who) - 1); }
              break;
            }
          } else toSay = "No... no listen";
        }
      }
    }
    if (toSay) return this.say(toSay);
    if (prob(1)) return this.visibleMessage(`<span class='emote'><b>${escapeHtml(this.name)}</b> ${pick(["bounces", "sways", "lights up for a bit, then stops", "vibrates", "jiggles"])}.</span>`);
    let t = 10;
    let slimesNear = 0, deadSlimes = 0;
    const friendsNear: Mob[] = [];
    for (const l of world.mobsInView(this, 7)) {
      if (l instanceof Slime && l !== this) { slimesNear++; if (l.stat === Stat.Dead) deadSlimes++; }
      if (f(l) > 0) { t += 20; friendsNear.push(l); }
    }
    if (this.nutrition < this.hungerNutrition()) t += 10;
    if (this.nutrition < this.starveNutrition()) t += 10;
    if (!(prob(2) && prob(t))) return;
    const p: string[] = [];
    if (this.target) p.push(`${this.target.name}... look yummy...`);
    if (this.nutrition < this.starveNutrition()) p.push("So... hungry...", "Very... hungry...", "Need... food...", "Must... eat...");
    else if (this.nutrition < this.hungerNutrition()) p.push("Hungry...", "Where food?", "I want to eat...");
    p.push("Rawr...", "Blop...", "Blorble...");
    if (this.rabid || this.attacked) p.push("Hrr...", "Nhuu...", "Unn...");
    if (this.mood === ":3") p.push("Purr...");
    if (this.attacked) p.push("Grrr...");
    if (this.bodytemperature < 273.15) p.push("Cold...");
    if (this.bodytemperature < 243.15) p.push("So... cold...", "Very... cold...");
    if (this.bodytemperature < 223.15) p.push("...", "C... c...");
    if (this.buckledTo) p.push("Nom...", "Yummy...");
    if (this.powerlevel > 3) p.push("Bzzz...");
    if (this.powerlevel > 5) p.push("Zap...");
    if (this.powerlevel > 8) p.push("Zap... Bzz...");
    if (this.mood === "sad") p.push("Bored...");
    if (slimesNear) p.push("Slime friend...");
    if (slimesNear > 1) p.push("Slime friends...");
    if (deadSlimes) p.push("What happened?");
    if (!slimesNear) p.push("Lonely...");
    for (const m of friendsNear) {
      p.push(`${m.name}... friend...`);
      if (this.nutrition < this.hungerNutrition()) p.push(`${m.name}... feed me...`);
    }
    if (!this.stat) this.say(pick(p));
  }

  // ---- being hit, fed and disciplined (slime.dm) ----
  disciplineSlime(user: Mob | null) {
    if (this.stat) return;
    if (prob(80) && !this.client) {
      this.discipline++;
      if (!this.isAdult && this.discipline === 1) this.attacked = 0;
    }
    this.target = null;
    if (this.buckledTo) this.feedstop(true);
    this.sstun = world.time + rand(20, 60);
    if (user) {
      const away = dirTo(user.x, user.y, this.x, this.y);
      this.step(away);
      this.addTimer(() => this.step(away), 3);
    }
  }

  override attackHand(user: Mob) {
    if (this.buckledTo && user instanceof Living) {
      const victim = this.buckledTo;
      const own = victim === user;
      if (prob(own ? 60 : 30)) {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} attempts to wrestle ${escapeHtml(this.name)} off${own ? "" : ` of ${escapeHtml(victim.name)}`}!</span>`);
        this.playSound("sound/weapons/punchmiss.ogg", 25, true);
      } else {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} manages to wrestle ${escapeHtml(this.name)} off${own ? "" : ` of ${escapeHtml(victim.name)}`}!</span>`);
        this.playSound("sound/weapons/thudswoosh.ogg", 50, true);
        this.disciplineSlime(user);
      }
      return true;
    }
    // A dead slime's surgery takes a help or disarm hand
    if (this.stat === Stat.Dead && Living.surgeryStep(user, this, () => {})) return true;
    const r = super.attackHand(user);
    if (user instanceof Living && user.intent !== Intent.Help) this.attacked += 10;
    return r;
  }

  override attackBy(item: Item, user: Mob) {
    if (this.stat === Stat.Dead && Living.surgeryStep(user, this, () => {})) return true;
    if (item.isType("/obj/item/stack/sheet/mineral/plasma") && !this.stat) {
      this.friends.set(user, (this.friends.get(user) ?? 0) + 1);
      user.toChat("<span class='notice'>You feed the slime the plasma. It chirps happily.</span>");
      (item as Item & { use?(n: number): boolean }).use?.(1);
      return true;
    }
    const handled = world.events.listenerCount("slimeItem") ? (() => { const out = { handled: false }; world.events.emit("slimeItem", this, item, user, out); return out.handled; })() : false;
    if (handled) return true;
    if (item.force > 0) {
      this.attacked += 10;
      if (prob(25)) {
        user.doAttackAnimation(this);
        user.changeNextMove(8);
        user.toChat(`<span class='danger'>${escapeHtml(item.name)} passes right through ${escapeHtml(this.name)}!</span>`);
        return true;
      }
      if (this.discipline && prob(50)) this.discipline = 0;
    }
    if (item.force >= 3) {
      const effect = this.isAdult ? Math.round(item.force / 2) : 2 * item.force;
      if (prob(10 + effect)) this.disciplineSlime(user);
    }
    return super.attackBy(item, user);
  }

  override bulletAct(p: { damage: number; damageType: string } & Atom): boolean {
    this.attacked += 10;
    if (p.damageType === "fire" || p.damageType === "burn") {
      this.adjustBruteLoss(-Math.abs(p.damage)); // burns heal slimes
      return false;
    }
    return super.bulletAct(p as never);
  }

  override empAct(severity: number) {
    super.empAct?.(severity);
    this.powerlevel = 0;
  }

  /** water hurts slimes (apply_water) */
  applyWater() {
    this.adjustBruteLoss(rand(15, 20));
    if (!this.client && this.target) {
      this.target = null;
      this.discipline++;
    }
  }

  override examine(user: Mob) {
    const l: string[] = [`This is <em>${escapeHtml(this.name)}</em>!`];
    if (this.stat === Stat.Dead) l.push("<span class='deadsay'>It is limp and unresponsive.</span>");
    else {
      if (this.stat === Stat.Unconscious) l.push("<span class='deadsay'>It appears to be alive but unresponsive.</span>");
      if (this.getBruteLoss()) l.push(`<span class='warning'>${this.getBruteLoss() < 40 ? "It has some punctures in its flesh!" : "<b>It has severe punctures and tears in its flesh!</b>"}</span>`);
      const p = this.powerlevel;
      if (p >= 2 && p <= 3) l.push("It is flickering gently with a little electrical activity.");
      else if (p >= 4 && p <= 5) l.push("It is glowing gently with moderate levels of electrical activity.");
      else if (p >= 6 && p <= 9) l.push("<span class='warning'>It is glowing brightly with high levels of electrical activity.</span>");
      else if (p === 10) l.push("<span class='warning'><b>It is radiating with massive levels of electrical activity!</b></span>");
    }
    void user;
    return l;
  }

  override statTabs() {
    const tabs = super.statTabs();
    const s = tabs.find((t) => t.name === "Status");
    const lines: [string, string][] = [];
    if (!this.docile) lines.push(["Nutrition", `${this.nutrition}/${this.maxNutrition()}`]);
    if (this.amountGrown >= SLIME_EVOLUTION_THRESHOLD) lines.push(["", this.isAdult ? "You can reproduce!" : "You can evolve!"]);
    lines.push(this.stat === Stat.Unconscious ? ["", "You are knocked out by high levels of BZ!"] : ["Power Level", String(this.powerlevel)]);
    if (s) s.lines.push(...lines);
    else tabs.unshift({ name: "Status", lines });
    return tabs;
  }

  // ---- death (death.dm): an adult splits off a rabid baby and shrinks back ----
  /** slime/gib(): no gibs, it's simply gone */
  override gib() {
    this.death(true);
    this.qdel();
  }
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    if (!gibbed && this.isAdult) {
      const t = this.getTurf();
      if (t) {
        const m = world.spawn<Slime>("/mob/living/simple_animal/slime", t, { colour: this.colour });
        m.rabid = true;
        m.regenerateIcons();
      }
      this.isAdult = false;
      this.maxHealth = 150;
      this.revive(true);
      this.name = this.realName = `${this.colour} baby slime (${this.number})`;
      this.regenerateIcons();
      this.grantActions();
      return;
    }
    if (this.buckledTo) this.feedstop(true);
    this.mood = "";
    super.death(gibbed);
    this.regenerateIcons();
  }
}

/** attack_slime(): a glomp, plus a shock from a charged slime on carbons */
export function slimeAttack(s: Slime, t: Living) {
  if (s.buckledTo) {
    if (s.buckledTo === t) s.feedstop();
    return;
  }
  if (t instanceof Slime) {
    if (t === s) return;
    if (t.buckledTo) {
      t.feedstop(true);
      s.visibleMessage(`<span class='danger'>${escapeHtml(s.name)} pulls ${escapeHtml(t.name)} off!</span>`);
      return;
    }
    t.attacked += 5;
    if (t.nutrition >= 100) {
      const steal = 50 + 40 * (s.isAdult ? 1 : 0);
      t.nutrition -= steal;
      s.addNutrition(steal);
    }
    if (t.health > 0) s.adjustBruteLoss(-10 - 10 * (s.isAdult ? 1 : 0));
    return;
  }
  if (t.hasTrait("pacifism" as never) || t.stat === Stat.Dead) return;
  s.doAttackAnimation(t);
  t.visibleMessage(`<span class='danger'>The ${escapeHtml(s.name)} glomps ${escapeHtml(t.name)}!</span>`, `<span class='userdanger'>The ${escapeHtml(s.name)} glomps you!</span>`);
  log(LogCategory.Attack, `${s.name} attacked ${t.ckey ?? ""}/${t.name}`);
  if (t instanceof Human) t.adjustBruteLoss(s.isAdult ? rand(10, 35) : rand(5, 25));
  if (t instanceof SimpleAnimal) t.adjustBruteLoss(s.isAdult ? rand(10, 35) : rand(5, 25));
  if (t instanceof Carbon && s.powerlevel > 0) {
    const stunprob = s.powerlevel * 7 + 10;
    if (prob(stunprob)) {
      s.powerlevel = Math.max(0, s.powerlevel - 3);
      t.visibleMessage(`<span class='danger'>The ${escapeHtml(s.name)} has shocked ${escapeHtml(t.name)}!</span>`, `<span class='userdanger'>The ${escapeHtml(s.name)} has shocked you!</span>`);
      doSparks(5, t);
      const power = s.powerlevel + rand(0, 3);
      t.paralyze(power * 20);
      t.stuttering = Math.max(t.stuttering, power);
      if (prob(stunprob) && s.powerlevel >= 8) t.adjustFireLoss(s.powerlevel * rand(6, 10));
    }
  }
}

// a player slime clicking someone: glomp
world.events.on("slimeClick", (s: Slime, t: Living) => slimeAttack(s, t));

registerType("/mob/living/simple_animal/slime", Slime);

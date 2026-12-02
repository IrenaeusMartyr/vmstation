// The revenant. Ported from modules/antagonists/revenant/ (revenant.dm, revenant_abilities.dm, revenant_antag.dm,
// revenant_blight.dm and revenant_spawn_event.dm) and _onclick/hud/revenanthud.dm.
//
// An invisible, incorporeal spirit that drifts through walls and feeds on the souls of the helpless. Essence is both
// its health and its mana: harvesting raises it, and stolen essence unlocks its spells (Defile, Overload Lights,
// Malfunction and Blight). Casting or feeding reveals it, and only while revealed can it be hurt. A null rod suppresses
// its powers. When it dies it leaves ectoplasm behind, which reforms into it a minute later unless it is scattered.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import type { HudPacket } from "@vmstation/shared";
import { dirOffset } from "@vmstation/shared";
import { SimpleAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Observer, followLink } from "../mobs/observer";
import { Light } from "../machinery/lights";
import { beam } from "../effects/beam";
import { doSparks } from "../effects/effects";
import { antiMagicCheck } from "../combat/anti_magic";
import { pollGhosts } from "../ghost_poll";
import { registerEvent } from "../events/events";
import { messageAdmins } from "../announce";
import { jsonStrings } from "../strings";
import { Disease, diseasesOf, forceContractDisease, registerDiseaseClass, DISEASE_SPREAD_NON_CONTAGIOUS, CURABLE, DISEASE_SEVERITY_HARMFUL } from "../disease/disease";
import { AntagDatum, Objective } from "./antag";
import { type Spell, AoeTurfSpell, addSpell, registerSpell } from "../spells/spell";
import { Telepathy } from "../spells/wizard_spells2";
import { NightVisionRevenant } from "../spells/night_vision";
import { LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE } from "../medical/internal_organs/eyes";
import { pick, prob, rand } from "../util";
import { log, LogCategory } from "../../log";

const SPELL = "/obj/effect/proc_holder/spell";
export const INVISIBILITY_REVENANT = 50;
const INVISIBILITY_ABSTRACT = 101;
const REVENANT_NAME_FILE = "revenant_names.json";

/** A /obj/effect/temp_visual/revenant (or its cracks) at something's location */
function spooky(at: Atom | null, type = "/obj/effect/temp_visual/revenant") {
  const T = at?.isTurf() ? at : at?.getTurf();
  if (T) world.spawn(type, T);
}

/** p_their(): the possessive pronoun for a mob's gender */
function pTheir(m: Mob, capitalized = false) {
  const g = (m as Mob & { gender?: string }).gender;
  const out = g === "male" ? "his" : g === "female" ? "her" : g === "plural" ? "their" : "its";
  return capitalized ? out[0].toUpperCase() + out.slice(1) : out;
}
/** p_theyre() */
function pTheyre(m: Mob, capitalized = false) {
  const g = (m as Mob & { gender?: string }).gender;
  const out = g === "male" ? "he's" : g === "female" ? "she's" : g === "plural" ? "they're" : "it's";
  return capitalized ? out[0].toUpperCase() + out.slice(1) : out;
}

/** isrevenant() */
export function isRevenant(m: unknown): m is Revenant {
  return m instanceof Revenant;
}

// ---- revenant.dm: the mob ----

export class Revenant extends SimpleAnimal {
  override type = "/mob/living/simple_animal/revenant";
  iconIdle = "revenant_idle";
  iconReveal = "revenant_revealed";
  iconStun = "revenant_stun";
  iconDrain = "revenant_draining";
  stasis = false;
  /** The resource, and health, of revenants */
  essence = 75;
  /** Essence regenerates every Life() tick up to this amount */
  essenceRegenCap = 75;
  essenceRegenerating = true;
  essenceRegenAmount = 5;
  /** How much essence it has stolen in total */
  essenceAccumulated = 0;
  /** Stolen essence still available for unlocks */
  essenceExcess = 0;
  /** Only a revealed revenant takes damage from normal sources */
  revealed = false;
  unrevealTime = 0;
  unstunTime = 0;
  /** A chaplain's null rod has blocked its abilities */
  inhibited = false;
  /** How much essence the soul being drained will yield */
  essenceDrained = 0;
  draining = false;
  /** A soul can only be harvested once */
  drainedMobs = new Set<Mob>();
  /** Perfect souls raise the regeneration cap by more, but are given back when it reforms */
  perfectsouls = 0;
  generatedObjectivesAndSpells = false;
  antag: RevenantAntag | null = null;

  override initialize() {
    super.initialize();
    this.name = "revenant";
    this.desc = "A malevolent spirit.";
    this.icon = "icons/mob/mob";
    this.iconState = this.iconIdle;
    this.invisibility = INVISIBILITY_REVENANT;
    this.seeInvisible = INVISIBILITY_REVENANT;
    this.lightingAlpha = LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE;
    this.density = false;
    this.wander = 0;
    this.maxHealth = Infinity;
    this.health = Infinity;
    this.harmIntentDamage = 0;
    this.responseHelp = "passes through";
    this.responseDisarm = "swings through";
    this.responseHarm = "punches through";
    this.friendlyVerb = "touches";
    this.unsuitableAtmosDamage = 0;
    this.minbodytemp = 0;
    this.maxbodytemp = Infinity;
    this.damageCoeff = { brute: 1, fire: 1, tox: 0, clone: 0, stamina: 0, oxy: 0 };
    // status_flags = 0: no stuns, knockdowns or pushes
    this.traits.add(Trait.StunImmune, "revenant");
    (this as Revenant & { mobBiotypes?: string[] }).mobBiotypes = ["spirit"];
    addSpell(this, new NightVisionRevenant().init());
    addSpell(this, new TelepathyRevenant().init());
    addSpell(this, new Defile().init());
    addSpell(this, new Overload().init());
    addSpell(this, new Blight().init());
    addSpell(this, new Malfunction().init());
    this.randomRevenantName();
  }

  /** canUseTopic(): it can't touch anything */
  canUseTopic() {
    return false;
  }

  randomRevenantName() {
    const S = jsonStrings<Record<string, string[]>>(REVENANT_NAME_FILE);
    this.name = `${pick(S.spirit_type)} of ${pick(S.adverb)}${pick(S.theme)}`;
  }

  /** Login(): the introduction, and the antagonist datum on the first login */
  onLogin() {
    this.toChat("<span class='deadsay'><span class='big bold'>You are a revenant.</span></span>");
    this.toChat("<b>Your formerly mundane spirit has been infused with alien energies and empowered into a revenant.</b>");
    this.toChat("<b>You are not dead, not alive, but somewhere in between. You are capable of limited interaction with both worlds.</b>");
    this.toChat("<b>You are invincible and invisible to everyone but other ghosts. Most abilities will reveal you, rendering you vulnerable.</b>");
    this.toChat("<b>To function, you are to drain the life essence from humans. This essence is a resource, as well as your health, and will power all of your abilities.</b>");
    this.toChat("<b><i>You do not remember anything of your past lives, nor will you remember anything about this one after your death.</i></b>");
    this.toChat("<b>Be sure to read <a href=\"https://vmstation.net/wiki/Revenant\">the wiki page</a> to learn more.</b>");
    if (!this.generatedObjectivesAndSpells) {
      this.generatedObjectivesAndSpells = true;
      this.client?.sendSound({ file: "sound/effects/ghost.ogg", volume: 100 });
      this.antag = new RevenantAntag(this, this.ckey ?? null);
      this.antag.onGain();
      this.antag.greet();
    }
  }

  // ---- Life, Stat, HUD and Say ----

  override life(seconds: number) {
    if (this.stasis) return;
    if (this.revealed && this.essence <= 0) this.death();
    if (this.unrevealTime && world.time >= this.unrevealTime) {
      this.unrevealTime = 0;
      this.revealed = false;
      this.invisibility = INVISIBILITY_REVENANT;
      this.toChat("<span class='revenboldnotice'>You are once more concealed.</span>");
    }
    if (this.unstunTime && world.time >= this.unstunTime) {
      this.unstunTime = 0;
      this.notransform = false;
      this.toChat("<span class='revenboldnotice'>You can move again!</span>");
    }
    // While inhibited, essence does not regenerate
    if (this.essenceRegenerating && !this.inhibited && this.essence < this.essenceRegenCap) {
      this.essence = Math.min(this.essenceRegenCap, this.essence + this.essenceRegenAmount);
      this.updateHud();
    }
    this.updateSpookyIcon();
    this.updateHud();
    super.life(seconds);
  }
  /** No simple-animal AI: it's always player-controlled */
  override aiTick() {}

  override statTabs() {
    const tabs = super.statTabs();
    const lines: [string, string][] = [
      ["", `Current essence: ${this.essence}/${this.essenceRegenCap}E`],
      ["", `Stolen essence: ${this.essenceAccumulated}E`],
      ["", `Unused stolen essence: ${this.essenceExcess}E`],
      ["", `Stolen perfect souls: ${this.perfectsouls}`],
    ];
    const s = tabs.find((t) => t.name === "Status");
    if (s) s.lines.push(...lines);
    else tabs.unshift({ name: "Status", lines });
    return tabs;
  }

  /** /datum/hud/revenant: the essence counter in the health slot, and the action buttons */
  override hudData(): HudPacket {
    const essencecolor = this.essence > this.essenceRegenCap ? "#9A5ACB" : !this.essence ? "#1D2953" : "#8F48C6";
    return {
      kind: "revenant",
      screenObjs: [{ id: "essence", icon: "icons/mob/actions", state: "bg_revenant", loc: "EAST-1:28,CENTER-1:15", name: "essence", text: `${this.essence}E`, textColor: essencecolor }],
      actions: this.actionButtons(),
    };
  }

  /** say(): heard only by other revenants and the dead */
  override say(message: string) {
    if (!message) return;
    log(LogCategory.Say, `${this.ckey}/${this.name} (revenant): ${message}`);
    const rendered = `<span class='revennotice'><b>${e(this.name)}</b> says, "${e(message)}"</span>`;
    for (const M of world.mobs) {
      if (M instanceof Revenant) M.toChat(rendered);
      else if (M instanceof Observer) M.toChat(`${followLink(this)} ${rendered}`);
    }
  }

  // ---- immunities ----

  /** ex_act(): immune to explosions */
  override exAct() {}
  /** blob_act(): blobs aren't in tune with the spirit world */
  override blobAct() {
    return undefined;
  }
  /** singularity_act(), narsie_act() and ratvar_act(): it is neither alive nor dead */
  singularityAct() {
    return 0;
  }
  narsieAct() {}
  ratvarAct() {}
  /** bullet_act(): projectiles pass straight through unless it's revealed */
  projectilesPassThrough() {
    return !this.revealed || this.stasis;
  }

  // ---- damage, gibbing and dying ----

  override attackBy(item: Item, user: Mob) {
    const r = super.attackBy(item, user);
    if (item.isType("/obj/item/nullrod")) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} violently flinches!</span>`, `<span class='revendanger'>As ${e(item.name)} passes through you, you feel your essence draining away!</span>`);
      this.adjustBruteLoss(25);
      this.inhibited = true;
      this.updateHud();
      this.addTimer(() => this.resetInhibit(), 30);
    }
    return r;
  }
  resetInhibit() {
    this.inhibited = false;
    this.updateHud();
  }

  /** adjustHealth(): essence is health, and only a revealed revenant takes damage */
  override adjustHealth(amount: number, _update = true, forced = false): number {
    if (!forced && !this.revealed) return 0;
    this.essence = Math.max(0, this.essence - amount);
    this.updateHud();
    if (!this.essence) this.death();
    return amount;
  }
  override updateHealth() {
    this.health = Infinity;
  }
  override dust() {
    this.death();
  }
  override gib() {
    this.death();
  }

  override death(_gibbed = false) {
    // It cannot die unless revealed, or twice
    if (!this.revealed || this.stasis) return;
    this.stasis = true;
    this.toChat(`<span class='revendanger'>NO! No... it's too late, you can feel your essence ${pick(["breaking apart", "drifting away"])}...</span>`);
    this.notransform = true;
    this.revealed = true;
    this.invisibility = 0;
    this.playSound("sound/effects/screech.ogg", 100, true);
    this.visibleMessage(`<span class='warning'>${e(this.name)} lets out a waning screech as violet mist swirls around its dissolving body!</span>`);
    this.iconState = "revenant_draining";
    // The original fades the alpha out ten steps a tick
    const fade = () => {
      if (this.destroyed) return;
      if (this.alpha > 10) {
        this.alpha -= 10;
        return void this.addTimer(fade, 1);
      }
      this.alpha = 0;
      this.visibleMessage(`<span class='danger'>${e(this.name)}'s body breaks apart into a fine pile of blue dust.</span>`);
      // The ectoplasm keeps the gained essence capacity, less any perfect souls
      const R = world.spawn<Ectoplasm>("/obj/item/ectoplasm/revenant", this.getTurf());
      R.essence = Math.max(this.essenceRegenCap - 15 * this.perfectsouls, 75);
      R.oldKey = this.client?.ckey ?? this.ckey ?? null;
      R.revenant = this;
      this.invisibility = INVISIBILITY_ABSTRACT;
      this.revealed = false;
      // Not allowed back into an invisible body
      this.ghostize(false);
    };
    fade();
  }

  // ---- reveal, stun, icon updates, cast checks and essence ----

  reveal(time: number) {
    if (time <= 0) return;
    this.revealed = true;
    this.invisibility = 0;
    if (!this.unrevealTime) {
      this.toChat("<span class='revendanger'>You have been revealed!</span>");
      this.unrevealTime = world.time + time;
    } else {
      this.toChat("<span class='revenwarning'>You have been revealed!</span>");
      this.unrevealTime += time;
    }
    this.updateSpookyIcon();
  }

  /** The revenant's own stun(): frozen in place for a while. Named apart from Living.stun(), which it is immune to */
  revenantStun(time: number) {
    if (time <= 0) return;
    this.notransform = true;
    if (!this.unstunTime) {
      this.toChat("<span class='revendanger'>You cannot move!</span>");
      this.unstunTime = world.time + time;
    } else {
      this.toChat("<span class='revenwarning'>You cannot move!</span>");
      this.unstunTime += time;
    }
    this.updateSpookyIcon();
  }

  updateSpookyIcon() {
    if (this.revealed) {
      if (this.notransform) this.iconState = this.draining ? this.iconDrain : this.iconStun;
      else this.iconState = this.iconReveal;
    } else this.iconState = this.iconIdle;
  }

  /** castcheck(): not from inside a wall or a dense object, not while inhibited, and only with the essence to pay */
  castcheck(essenceCost: number) {
    const T = this.getTurf();
    if (!T || T.isType("/turf/closed")) {
      this.toChat("<span class='revenwarning'>You cannot use abilities from inside of a wall.</span>");
      return false;
    }
    for (const O of T.contents) {
      if (O instanceof Obj && O.density && !O.canPass(this, T, T)) {
        this.toChat("<span class='revenwarning'>You cannot use abilities inside of a dense object.</span>");
        return false;
      }
    }
    if (this.inhibited) {
      this.toChat("<span class='revenwarning'>Your powers have been suppressed by nulling energy!</span>");
      return false;
    }
    if (!this.changeEssenceAmount(essenceCost, true)) {
      this.toChat("<span class='revenwarning'>You lack the essence to use that ability.</span>");
      return false;
    }
    return true;
  }

  unlock(essenceCost: number) {
    if (this.essenceExcess < essenceCost) return false;
    this.essenceExcess -= essenceCost;
    this.updateHud();
    return true;
  }

  changeEssenceAmount(essenceAmt: number, silent = false, source: Atom | null = null) {
    if (this.essence + essenceAmt < 0) return false;
    this.essence = Math.max(0, this.essence + essenceAmt);
    if (essenceAmt > 0) {
      this.essenceAccumulated = Math.max(0, this.essenceAccumulated + essenceAmt);
      this.essenceExcess = Math.max(0, this.essenceExcess + essenceAmt);
    }
    this.updateHud();
    if (!silent) {
      if (essenceAmt > 0) this.toChat(`<span class='revennotice'>Gained ${essenceAmt}E${source ? ` from ${e(source.name)}` : ""}.</span>`);
      else this.toChat(`<span class='revenminor'>Lost ${essenceAmt}E${source ? ` from ${e(source.name)}` : ""}.</span>`);
    }
    return true;
  }

  /** death_reset(): back to full concealment when it reforms */
  deathReset() {
    this.revealed = false;
    this.unrevealTime = 0;
    this.notransform = false;
    this.unstunTime = 0;
    this.inhibited = false;
    this.draining = false;
    this.invisibility = INVISIBILITY_REVENANT;
    this.alpha = 255;
    this.stasis = false;
  }

  // ---- movement: INCORPOREAL_MOVE_JAUNT while concealed ----

  override relayMove(dir: number) {
    // notransform: stunned, or dissolving
    if (this.notransform) return;
    if (this.revealed) return super.relayMove(dir);
    const t = this.getTurf();
    if (!t) return;
    const [dx, dy] = dirOffset(dir);
    const stepTurf = world.turfAt(t.x + dx, t.y + dy, t.z);
    if (stepTurf) {
      // Salt bars the way, and reveals and freezes the revenant that tried it
      const salt = stepTurf.contents.find((c) => c.isType("/obj/effect/decal/cleanable/food/salt"));
      if (salt) {
        this.toChat(`<span class='warning'>${e(salt.name)} bars your passage!</span>`);
        this.reveal(20);
        this.revenantStun(20);
        return;
      }
      if ((stepTurf as Turf & { noJaunt?: boolean }).noJaunt) return void this.toChat("<span class='warning'>Some strange aura is blocking the way.</span>");
      if (stepTurf.contents.some((c) => c.isType("/obj/effect/blessing"))) return void this.toChat("<span class='warning'>Holy energies block your path!</span>");
      this.glideMs = 100;
      this.forceMove(stepTurf);
    }
    this.dir = dir;
  }

  // ---- revenant_abilities.dm: ClickOn() and Harvest() ----

  /** ClickOn(): revenants can't interact with the world directly; clicking a human tries to harvest them */
  customClickOn(A: Atom, params: { shift?: boolean; alt?: boolean; ctrl?: boolean; button?: string }) {
    // Shift and alt clicks fall through to examining and the turf listing
    if (params.shift || params.alt) return false;
    if (A instanceof Human) {
      if (this.drainedMobs.has(A)) this.toChat(`<span class='revenwarning'>${e(A.name)}'s soul is dead and empty.</span>`);
      else if (Math.max(Math.abs(A.x - this.x), Math.abs(A.y - this.y)) <= 1 && A.z === this.z) void this.harvest(A);
    }
    return true;
  }

  /** Harvest(): feel out the soul, then siphon it. A mind and a living body both make it richer */
  async harvest(target: Human) {
    if (!this.castcheck(0)) return;
    if (this.draining) return void this.toChat("<span class='revenwarning'>You are already siphoning the essence of a soul!</span>");
    const Their = pTheir(target, true);
    if (!target.stat) {
      this.toChat(`<span class='revennotice'>${Their} soul is too strong to harvest.</span>`);
      if (prob(10)) target.toChat("You feel as if you are being watched.");
      return;
    }
    this.faceAtom(target);
    this.draining = true;
    this.essenceDrained += rand(15, 20);
    this.toChat(`<span class='revennotice'>You search for the soul of ${e(target.name)}.</span>`);
    const done = () => {
      this.draining = false;
      this.essenceDrained = 0;
    };
    // Did they get deleted in that second?
    if (!(await this.doAfter(rand(10, 20), target, { needHands: false }))) return done();
    if (target.ckey) {
      this.toChat(`<span class='revennotice'>${Their} soul burns with intelligence.</span>`);
      this.essenceDrained += rand(20, 30);
    }
    if (target.stat !== Stat.Dead) {
      this.toChat(`<span class='revennotice'>${Their} soul blazes with life!</span>`);
      this.essenceDrained += rand(40, 50);
    } else this.toChat(`<span class='revennotice'>${Their} soul is weak and faltering.</span>`);
    if (!(await this.doAfter(rand(15, 20), target, { needHands: false }))) return done();
    const d = this.essenceDrained;
    if (d >= 90) this.toChat(`<span class='revenbignotice'>Ah, the perfect soul. ${e(target.name)} will yield massive amounts of essence to you.</span>`);
    else if (d >= 70) this.toChat(`<span class='revenboldnotice'>Such a feast! ${e(target.name)} will yield much essence to you.</span>`);
    else if (d >= 30) this.toChat(`<span class='revennotice'>${e(target.name)} will yield an average amount of essence.</span>`);
    else if (d >= 1) this.toChat(`<span class='revennotice'>${e(target.name)} will not yield much essence. Still, every bit counts.</span>`);
    if (!(await this.doAfter(rand(15, 25), target, { needHands: false }))) {
      this.toChat(`<span class='revenwarning'>You are not close enough to siphon ${e(target.name)}'s soul. The link has been broken.</span>`);
      return done();
    }
    if (!target.stat) {
      this.toChat(`<span class='revenwarning'>${pTheyre(target, true)} now powerful enough to fight off your draining.</span>`);
      target.toChat("<span class='boldannounce'>You feel something tugging across your body before subsiding.</span>");
      return done();
    }
    this.toChat(`<span class='revenminor'>You begin siphoning essence from ${e(target.name)}'s soul.</span>`);
    if (target.stat !== Stat.Dead) target.toChat("<span class='warning'>You feel a horribly unpleasant draining sensation as your grip on life weakens...</span>");
    if (target.stat === Stat.SoftCrit) target.stun(46);
    this.reveal(46);
    this.revenantStun(46);
    target.visibleMessage(`<span class='warning'>${e(target.name)} suddenly rises slightly into the air, ${pTheir(target)} skin turning an ashy gray.</span>`);
    if (antiMagicCheck(target, false, true)) {
      this.toChat(`<span class='revenminor'>Something's wrong! ${e(target.name)} seems to be resisting the siphoning, leaving you vulnerable!</span>`);
      target.visibleMessage(`<span class='warning'>${e(target.name)} slumps onto the ground.</span>`, "<span class='revenwarning'>Violet lights, dancing in your vision, receding--</span>");
      this.draining = false;
      return;
    }
    const B = beam(this, target, "drain_life", "icons/effects/beam.dmi", 1e9);
    // As one cannot prove the existence of ghosts, ghosts cannot prove the existence of the target they were draining
    if (await this.doAfter(46, target, { needHands: false })) {
      this.changeEssenceAmount(this.essenceDrained, false, target);
      if (this.essenceDrained <= 90 && target.stat !== Stat.Dead) {
        this.essenceRegenCap += 5;
        this.toChat(`<span class='revenboldnotice'>The absorption of ${e(target.name)}'s living soul has increased your maximum essence level. Your new maximum essence is ${this.essenceRegenCap}.</span>`);
      }
      if (this.essenceDrained > 90) {
        this.essenceRegenCap += 15;
        this.perfectsouls++;
        this.toChat(`<span class='revenboldnotice'>The perfection of ${e(target.name)}'s soul has increased your maximum essence level. Your new maximum essence is ${this.essenceRegenCap}.</span>`);
      }
      this.toChat(`<span class='revennotice'>${e(target.name)}'s soul has been considerably weakened and will yield no more essence for the time being.</span>`);
      target.visibleMessage(`<span class='warning'>${e(target.name)} slumps onto the ground.</span>`, "<span class='revenwarning'>Violets lights, dancing in your vision, getting clo--</span>");
      this.drainedMobs.add(target);
      target.death(false);
      log(LogCategory.Attack, `${this.ckey}/${this.name} (revenant) harvested ${target.ckey ?? "npc"}/${target.realName}`);
    } else {
      this.toChat(`<span class='revenwarning'>${e(target.name)} has been drawn out of your grasp. The link has been broken.</span>`);
      if (!target.destroyed) target.visibleMessage(`<span class='warning'>${e(target.name)} slumps onto the ground.</span>`, "<span class='revenwarning'>Violets lights, dancing in your vision, receding--</span>");
    }
    B.end();
    done();
  }
}

world.events.on("mobLogin", (mob: Mob) => {
  if (mob instanceof Revenant) mob.onLogin();
});

// ---- revenant.dm: the ectoplasm it reforms from ----

export class Ectoplasm extends Item {
  override type = "/obj/item/ectoplasm/revenant";
  /** The maximum essence of the reforming revenant */
  essence = 75;
  reforming = true;
  inert = false;
  /** The previous revenant's key, which gets first pick on reform */
  oldKey: string | null = null;
  revenant: Revenant | null = null;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.tryReform(), 600);
  }
  scatter() {
    this.qdel();
  }
  tryReform() {
    if (this.destroyed) return;
    if (this.reforming) {
      this.reforming = false;
      void this.reform();
    } else {
      this.inert = true;
      this.visibleMessage(`<span class='warning'>${e(this.name)} settles down and seems lifeless.</span>`);
    }
  }
  override attackSelf(user: Mob) {
    if (!this.reforming || this.inert) return super.attackSelf(user);
    user.visibleMessage(`<span class='notice'>${e(user.name)} scatters ${e(this.name)} in all directions.</span>`, `<span class='notice'>You scatter ${e(this.name)} across the area. The particles slowly fade away.</span>`);
    user.unequip(this, true);
    this.forceMove(user.getTurf());
    this.scatter();
  }
  throwImpact(_hit: Atom | null = null, _thrower: Atom | null = null) {
    if (this.inert) return;
    this.visibleMessage(`<span class='notice'>${e(this.name)} breaks into particles upon impact, which fade away to nothingness.</span>`);
    this.scatter();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.inert) out.push("<span class='revennotice'>It seems inert.</span>");
    else if (this.reforming) out.push("<span class='revenwarning'>It is shifting and distorted. It would be wise to destroy this.</span>");
    return out;
  }
  suicideAct(user: Mob) {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is inhaling ${e(this.name)}! It looks like ${pTheyre(user)} trying to visit the shadow realm!</span>`);
    this.scatter();
    return "oxyloss";
  }

  async reform() {
    const rev = this.revenant;
    if (this.destroyed || !rev || rev.destroyed || this.inert) return;
    messageAdmins("Revenant ectoplasm was left undestroyed for 1 minute and is reforming into a new revenant.");
    // In case it's in a backpack or someone's hand
    this.forceMove(this.getTurf());
    rev.forceMove(this.loc);
    // The old player only comes back if they're dead (a ghost or a dead body)
    let player = this.oldKey ? [...world.players].find((p) => p.ckey === this.oldKey && p.mob && (p.mob instanceof Observer || p.mob.stat === Stat.Dead)) ?? null : null;
    if (!player) {
      messageAdmins("The new revenant's old client either could not be found or is in a new, living mob - grabbing a random candidate instead...");
      const candidates = await pollGhosts(`Do you want to be ${rev.name} (reforming)?`, 5);
      if (this.destroyed || rev.destroyed) return;
      if (!candidates.length) {
        rev.qdel();
        messageAdmins("No candidates were found for the new revenant. Oh well!");
        this.inert = true;
        this.visibleMessage(`<span class='revenwarning'>${e(this.name)} settles down and seems lifeless.</span>`);
        return;
      }
      player = pick(candidates);
    }
    const key = player.ckey;
    messageAdmins(`${e(key)} has been ${this.oldKey === key ? "re" : ""}made into a revenant by reforming ectoplasm.`);
    log(LogCategory.Game, `${key} was ${this.oldKey === key ? "re" : ""}made as a revenant by reforming ectoplasm.`);
    this.visibleMessage(`<span class='revenboldnotice'>${e(this.name)} suddenly rises into the air before fading away.</span>`);
    rev.essence = this.essence;
    rev.essenceRegenCap = this.essence;
    rev.deathReset();
    player.setMob(rev);
    this.revenant = null;
    this.qdel();
  }

  override destroy() {
    if (this.revenant && !this.revenant.destroyed) this.revenant.qdel();
    this.revenant = null;
    super.destroy();
  }
}

// ---- revenant_abilities.dm: the spells ----

/** Transmit: the revenant's only direct way to communicate. Sends a single message silently to a single mob */
export class TelepathyRevenant extends Telepathy {
  override type = `${SPELL}/targeted/telepathy/revenant`;
  override name = "Revenant Transmit";
  override panel = "Revenant Abilities";
  override actionIcon = "icons/mob/actions/actions_revenant";
  override actionIconState = "r_transmit";
  override actionBackgroundIconState = "bg_revenant";
  override notice = "revennotice";
  override boldnotice = "revenboldnotice";
  override holyCheck = true;
  override tinfoilCheck = false;
}

/** /obj/effect/proc_holder/spell/aoe_turf/revenant: locked until bought with stolen essence, then paid for with essence */
export abstract class RevenantSpell extends AoeTurfSpell {
  override clothesReq = false;
  override actionIcon = "icons/mob/actions/actions_revenant";
  override actionBackgroundIconState = "bg_revenant";
  override panel = "Revenant Abilities (Locked)";
  /** initial(name) */
  baseName = "Report this to a coder";
  /** How long it reveals the revenant, in deciseconds */
  reveal = 80;
  /** How long it stuns the revenant, in deciseconds */
  stun = 20;
  locked = true;
  unlockAmount = 100;
  castAmount = 50;

  override init() {
    this.name = this.locked ? `${this.baseName} (${this.unlockAmount}SE)` : `${this.baseName} (${this.castAmount}E)`;
    return super.init();
  }

  override canCast(user: Mob | null = this.owner): boolean {
    if (this.chargeCounter < this.chargeMax) return false;
    // Badmins, no
    if (!(user instanceof Revenant)) return true;
    if (user.inhibited) return false;
    if (this.locked && user.essenceExcess <= this.unlockAmount) return false;
    if (user.essence <= this.castAmount) return false;
    return true;
  }

  /** attempt_cast(): unlocking takes the cast, otherwise pay, reveal and stun */
  attemptCast(user: Mob | null): boolean {
    if (!(user instanceof Revenant)) {
      // Please don't give this to a non-revenant
      this.name = this.baseName;
      if (this.locked) {
        this.panel = "Revenant Abilities";
        this.locked = false;
      }
      return true;
    }
    if (this.locked) {
      if (!user.unlock(this.unlockAmount)) {
        this.chargeCounter = this.chargeMax;
        return false;
      }
      this.name = `${this.baseName} (${this.castAmount}E)`;
      user.toChat(`<span class='revennotice'>You have unlocked ${e(this.baseName)}!</span>`);
      this.panel = "Revenant Abilities";
      this.locked = false;
      this.chargeCounter = this.chargeMax;
      this.updateButtonIcon();
      return false;
    }
    if (!user.castcheck(-this.castAmount)) {
      this.chargeCounter = this.chargeMax;
      return false;
    }
    this.name = `${this.baseName} (${this.castAmount}E)`;
    user.reveal(this.reveal);
    user.revenantStun(this.stun);
    this.updateButtonIcon();
    return true;
  }
}

/** Overload Lights: lit lights flare and spark, then arc lightning into everyone near them */
export class Overload extends RevenantSpell {
  override type = `${SPELL}/aoe_turf/revenant/overload`;
  override baseName = "Overload Lights";
  override desc = "Directs a large amount of essence into nearby electrical lights, causing lights to shock those nearby.";
  override chargeMax = 200;
  override range = 5;
  override stun = 30;
  override unlockAmount = 25;
  override castAmount = 40;
  shockRange = 2;
  shockDamage = 15;
  override actionIconState = "overload_lights";
  override cast(targets: Atom[], user: Mob | null) {
    if (!this.attemptCast(user)) return;
    for (const T of targets) this.overload(T as Turf, user);
  }
  overload(T: Turf, user: Mob | null) {
    for (const L of T.contents) {
      if (!(L instanceof Light)) continue;
      if (!L.on) return;
      L.visibleMessage(`<span class='warning'><b>${e(L.name)} suddenly flares brightly and begins to spark!</b></span>`);
      doSparks(4, L);
      spooky(L);
      L.addTimer(() => this.overloadShock(L, user), 20);
    }
  }
  overloadShock(L: Light, user: Mob | null) {
    // Wait, don't shock me
    if (!L.on) return;
    L.flick(`${L.baseState}2`);
    for (const M of world.mobsInView(L, this.shockRange)) {
      if (!(M instanceof Human) || M === user) continue;
      beam(L, M, "purple_lightning", "icons/effects/beam.dmi", 5);
      if (!antiMagicCheck(M, false, true)) M.electrocuteAct(this.shockDamage, L, 1, true);
      doSparks(4, M);
      M.playSound("sound/machines/defib_zap.ogg", 50, true, -1);
    }
  }
}

/** Defile: corrupts the area around it, and dispels holy auras on floors */
export class Defile extends RevenantSpell {
  override type = `${SPELL}/aoe_turf/revenant/defile`;
  override baseName = "Defile";
  override desc = "Twists and corrupts the nearby area as well as dispelling holy auras on floors.";
  override chargeMax = 150;
  override range = 4;
  override stun = 20;
  override reveal = 40;
  override unlockAmount = 10;
  override castAmount = 30;
  override actionIconState = "defile";
  override cast(targets: Atom[], user: Mob | null) {
    if (!this.attemptCast(user)) return;
    for (const T of targets) this.defile(T as Turf);
  }
  defile(T: Turf) {
    for (const B of [...T.contents]) {
      if (!B.isType("/obj/effect/blessing")) continue;
      B.qdel();
      spooky(T);
    }
    if (!T.isType("/turf/open/floor/plating") && !T.isType("/turf/open/floor/engine/cult") && T.isType("/turf/open/floor") && prob(15)) {
      const floor = T as Turf & { intact?: boolean; floorTile?: string | null; broken?: boolean; burnt?: boolean; makePlating?(force?: boolean): void };
      if (floor.intact !== false && floor.floorTile) world.spawn(floor.floorTile, floor);
      floor.broken = false;
      floor.burnt = false;
      floor.makePlating?.(true);
    }
    if (T.type === "/turf/closed/wall" && prob(15)) {
      spooky(T);
      T.changeTurf("/turf/closed/wall/rust");
    }
    if (T.type === "/turf/closed/wall/r_wall" && prob(10)) {
      spooky(T);
      T.changeTurf("/turf/closed/wall/r_wall/rust");
    }
    for (const salt of [...T.contents]) {
      if (!salt.isType("/obj/effect/decal/cleanable/food/salt")) continue;
      spooky(T);
      salt.qdel();
    }
    for (const c of [...T.contents]) {
      if (c.isType("/obj/structure/closet")) (c as Atom & { open?(): unknown }).open?.();
      else if (c.isType("/obj/structure/bodycontainer")) {
        const holder = c as Atom & { connected?: Atom | null; open?(): unknown };
        if (holder.connected?.loc === holder) holder.open?.();
      } else if (c.isType("/obj/machinery/dna_scannernew")) (c as Atom & { open?(): unknown }).open?.();
      else if (c.isType("/obj/structure/window")) {
        const window = c as Atom & { takeDamage?(n: number): unknown; fulltile?: boolean };
        window.takeDamage?.(rand(30, 80));
        if (!window.destroyed && window.fulltile) spooky(window, "/obj/effect/temp_visual/revenant/cracks");
      } else if (c instanceof Light) c.flicker(20);
    }
  }
}

/** Malfunction: makes bad things happen to robots and machines. Deliberately not an EMP, which would wreck malf AIs */
export class Malfunction extends RevenantSpell {
  override type = `${SPELL}/aoe_turf/revenant/malfunction`;
  override baseName = "Malfunction";
  override desc = "Corrupts and damages nearby machines and mechanical objects.";
  override chargeMax = 200;
  override range = 4;
  override castAmount = 60;
  override unlockAmount = 125;
  override actionIconState = "malfunction";
  override cast(targets: Atom[], user: Mob | null) {
    if (!this.attemptCast(user)) return;
    for (const T of targets) this.malfunction(T as Turf, user);
  }
  malfunction(T: Turf, user: Mob | null) {
    for (const bot of [...T.contents]) {
      if (!bot.isType("/mob/living/simple_animal/bot")) continue;
      const B = bot as unknown as Atom & { emagged: number; locked: boolean; open: boolean };
      if (B.emagged) continue;
      spooky(B);
      B.locked = false;
      B.open = true;
      B.emagAct(null);
    }
    for (const human of [...T.contents]) {
      if (!(human instanceof Human) || human === user) continue;
      if (antiMagicCheck(human, false, true)) continue;
      human.toChat(`<span class='revenwarning'>You feel ${pick(["your sense of direction flicker out", "a stabbing pain in your head", "your mind fill with static"])}.</span>`);
      spooky(human);
      human.empAct(1);
    }
    for (const thing of [...T.contents]) {
      if (!(thing instanceof Obj)) continue;
      // Not SMESes or APCs
      if (thing.isType("/obj/machinery/power/apc") || thing.isType("/obj/machinery/power/smes")) continue;
      if (prob(20)) {
        if (prob(50)) spooky(thing);
        thing.emagAct(null);
      } else if (!thing.isType("/obj/machinery/clonepod")) thing.empAct(1);
    }
    // Cyborgs only, not the AI
    for (const S of [...T.contents]) {
      if (!S.isType("/mob/living/silicon/robot")) continue;
      S.playSound("sound/machines/warning-buzzer.ogg", 50, true);
      spooky(S);
      doSparks(3, S);
      S.empAct(1);
    }
  }
}

/** Blight: infects nearby humans, and in general messes living things up */
export class Blight extends RevenantSpell {
  override type = `${SPELL}/aoe_turf/revenant/blight`;
  override baseName = "Blight";
  override desc = "Causes nearby living things to waste away.";
  override chargeMax = 200;
  override range = 3;
  override castAmount = 50;
  override unlockAmount = 75;
  override actionIconState = "blight";
  override cast(targets: Atom[], user: Mob | null) {
    if (!this.attemptCast(user)) return;
    for (const T of targets) this.blight(T as Turf, user);
  }
  blight(T: Turf, user: Mob | null) {
    for (const mob of [...T.contents]) {
      if (!(mob instanceof Living) || mob === user) continue;
      if (antiMagicCheck(mob, false, true)) continue;
      spooky(mob);
      if (mob instanceof Carbon) {
        if (mob instanceof Human) {
          // Reset when the blight is cured
          mob.forcedColour = "#1d2953";
          mob.updateIcon();
          let blightfound = false;
          for (const blight of diseasesOf(mob)) {
            if (!(blight instanceof RevBlight)) continue;
            blightfound = true;
            if (blight.stage < 5) blight.stage++;
          }
          if (!blightfound) {
            forceContractDisease(mob, new RevBlight(), false);
            mob.toChat(`<span class='revenminor'>You feel ${pick(["suddenly sick", "a surge of nausea", "like your skin is <i>wrong</i>"])}.</span>`);
          }
        } else (mob as Carbon & { reagents?: { addReagent(p: string, n: number): unknown } }).reagents?.addReagent("/datum/reagent/toxin/plasma", 5);
      } else mob.adjustToxLoss(5);
    }
    // Messing with the botanists
    for (const plant of [...T.contents]) {
      if (!plant.isType("/obj/structure/spacevine") && !plant.isType("/obj/structure/glowshroom")) continue;
      plant.color = "#823abb";
      spooky(plant);
      plant.addTimer(() => plant.destroyed || plant.qdel(), 10);
    }
    for (const tray of [...T.contents]) {
      if (!tray.isType("/obj/machinery/hydroponics")) continue;
      const H = tray as unknown as Atom & { pestlevel: number; weedlevel: number; toxic: number; updateIcon?(): void };
      spooky(H);
      H.pestlevel = rand(8, 10);
      H.weedlevel = rand(8, 10);
      H.toxic = rand(45, 55);
      H.updateIcon?.();
    }
  }
}

for (const C of [TelepathyRevenant, Overload, Defile, Malfunction, Blight]) registerSpell(new C().type, C as unknown as new () => Spell);

// ---- revenant_blight.dm: Unnatural Wasting ----

export class RevBlight extends Disease {
  /** The highest stage reached */
  stagedamage = 0;
  /** The final stage's effects have played, and the cure is on its way */
  finalstage = false;
  constructor(path = "/datum/disease/revblight") {
    super(path);
    this.name = "Unnatural Wasting";
    this.maxStages = 5;
    this.stageProb = 10;
    this.spreadFlags = DISEASE_SPREAD_NON_CONTAGIOUS;
    this.cureText = "Holy water or extensive rest.";
    this.spreadText = "A burst of unholy energy";
    this.cures = ["/datum/reagent/water/holywater"];
    // A higher chance to cure, because revenants are cruel
    this.cureChance = 50;
    this.agent = "Unholy Forces";
    this.viableMobtypes = ["/mob/living/carbon/human"];
    this.diseaseFlags = CURABLE;
    this.permeabilityMod = 1;
    this.severity = DISEASE_SEVERITY_HARMFUL;
  }

  override cure(addResistance = true) {
    const M = this.affectedMob;
    if (M) {
      if (M.color === "#1d2953") M.color = null;
      if (M instanceof Human) {
        M.forcedColour = null;
        M.updateIcon();
      }
      M.toChat("<span class='notice'>You feel better.</span>");
    }
    super.cure(addResistance);
  }

  override stageAct() {
    const M = this.affectedMob;
    if (!M) return;
    if (!this.finalstage) {
      // Lying down lets it pass
      if ((M.lying || M.resting) && prob(this.stage * 6)) return void this.cure();
      if (prob(this.stage * 3)) {
        M.toChat(`<span class='revennotice'>You suddenly feel ${pick(["sick and tired", "disoriented", "tired and confused", "nauseated", "faint", "dizzy"])}...</span>`);
        M.confused += 8;
        M.adjustStaminaLoss(20);
        spooky(M);
      }
      if (this.stagedamage < this.stage) {
        this.stagedamage++;
        // About thirty toxin damage over the whole course
        M.adjustToxLoss(this.stage * 2);
        spooky(M);
      }
      if (prob(45)) M.adjustStaminaLoss(this.stage);
    }
    // The stage only rises after the stage damage
    super.stageAct();
    if (!this.affectedMob) return;
    switch (this.stage) {
      case 2:
        if (prob(5)) M.emote("pale");
        break;
      case 3:
        if (prob(10)) M.emote(pick(["pale", "shiver"]));
        break;
      case 4:
        if (prob(15)) M.emote(pick(["pale", "shiver", "cries"]));
        break;
      case 5:
        if (!this.finalstage) {
          this.finalstage = true;
          M.toChat(`<span class='revenbignotice'>You feel like ${pick(["nothing's worth it anymore", "nobody ever needed your help", "nothing you did mattered", "everything you tried to do was worthless"])}.</span>`);
          M.adjustStaminaLoss(45);
          spooky(M);
          if (M instanceof Human) {
            M.forcedColour = "#1d2953";
            M.updateIcon();
          }
          M.visibleMessage(`<span class='warning'>${e(M.name)} looks terrifyingly gaunt...</span>`, "<span class='revennotice'>You suddenly feel like your skin is <i>wrong</i>...</span>");
          M.color = "#1d2953";
          M.addTimer(() => this.affectedMob && this.cure(), 100);
        }
        break;
    }
  }
}
registerDiseaseClass("/datum/disease/revblight", RevBlight as unknown as new (path?: string) => Disease);

// ---- revenant_antag.dm and the objectives ----

/** Absorb a few hundred essence from the crew */
export class RevenantObjective extends Objective {
  targetAmount = rand(350, 600);
  explanation = "";
  constructor(owner: AntagDatum, private R: Revenant) {
    super(owner);
    this.explanation = `Absorb ${this.targetAmount} points of essence from humans.`;
  }
  check() {
    const R = this.R;
    if (!R || R.destroyed || R.stat === Stat.Dead) return false;
    return R.essenceAccumulated >= this.targetAmount;
  }
}

/** A flavour objective, always complete */
export class RevenantFluffObjective extends Objective {
  explanation = pick([
    "Assist and exacerbate existing threats at critical moments.",
    "Avoid killing in plain sight.",
    "Cause as much chaos and anger as you can without being killed.",
    "Damage and render as much of the station rusted and unusable as possible.",
    "Disable and cause malfunctions in as many machines as possible.",
    "Ensure that any holy weapons are rendered unusable.",
    "Hinder the crew while attempting to avoid being noticed.",
    "Make the crew as miserable as possible.",
    "Make the clown as miserable as possible.",
    "Make the captain as miserable as possible.",
    "Prevent the use of energy weapons where possible.",
  ]);
  check() {
    return true;
  }
}

export class RevenantAntag extends AntagDatum {
  override id = "revenant";
  override name = "Revenant";
  constructor(public revenant: Revenant, ckey: string | null) {
    super(null, ckey);
  }
  /** forge_objectives() */
  override onGain() {
    this.objectives.push(new RevenantObjective(this, this.revenant), new RevenantFluffObjective(this));
    super.onGain();
  }
  /** greet(): just the objectives */
  override greet() {
    this.revenant.toChat("<b>Your current objectives:</b>");
    this.objectives.forEach((o, i) => this.revenant.toChat(`<b>Objective #${i + 1}</b>: ${e(o.explanation)}`));
    this.greeted = true;
  }
}

// ---- revenant_spawn_event.dm ----

const REVENANT_SPAWN_THRESHOLD = 20;
const MAX_SPAWN_ATTEMPT = 3;

/** spawn_role(): needs enough dead to feed on, then a volunteer near the bodies or the morgue */
async function spawnRevenant(ignoreMobcheck = false): Promise<"waiting" | "players" | "map" | "success"> {
  if (!ignoreMobcheck) {
    const deadMobs = [...world.mobs].filter((m) => m instanceof Observer || m.stat === Stat.Dead).length;
    if (deadMobs < REVENANT_SPAWN_THRESHOLD) {
      messageAdmins(`Event attempted to spawn a revenant, but there were only ${deadMobs}/${REVENANT_SPAWN_THRESHOLD} dead mobs.`);
      return "waiting";
    }
  }
  const candidates = await pollGhosts("Do you wish to be considered for the special role of 'revenant'?", 30);
  if (!candidates.length) return "players";
  const selected = pick(candidates);
  const onStation = (T: Turf | null) => !!T && world.level(T.z)?.trait === "station";
  let spawnLocs: Turf[] = [];
  // Any dead bodies
  for (const L of world.mobs) {
    if (!(L instanceof Living) || L.stat !== Stat.Dead) continue;
    const T = L.getTurf();
    if (T && (onStation(T) || T.z === world.stationZ)) spawnLocs.push(T);
  }
  // The morgue trays and crematoriums, if there weren't many bodies on the station
  if (spawnLocs.length < 15) {
    for (const bc of world.atoms.values()) {
      if (!bc.isType("/obj/structure/bodycontainer")) continue;
      const T = bc.getTurf();
      if (T && (onStation(T) || T.z === world.stationZ)) spawnLocs.push(T);
    }
  }
  // The carp spawns
  if (!spawnLocs.length) for (const L of world.atoms.values()) if (L.isType("/obj/effect/landmark/carpspawn") && L.loc?.isTurf()) spawnLocs.push(L.loc as Turf);
  // The player's own location
  if (!spawnLocs.length) {
    const T = selected.mob?.getTurf();
    if (T) spawnLocs = [T];
  }
  if (!spawnLocs.length) return "map";
  const revvie = world.spawn<Revenant>("/mob/living/simple_animal/revenant", pick(spawnLocs));
  selected.setMob(revvie);
  messageAdmins(`${e(revvie.ckey ?? "?")}/${e(revvie.name)} has been made into a revenant by an event.`);
  log(LogCategory.Game, `${revvie.ckey}/${revvie.name} was spawned as a revenant by an event.`);
  for (const p of world.players) if (p.mob instanceof Observer) p.toChat(`<span class='deadsay'>${followLink(revvie)} A revenant has risen: <b>${e(revvie.name)}</b>.</span>`);
  return "success";
}

/** ghost_role/try_spawning(): waits and retries while there aren't enough dead */
async function trySpawning(retry = 0) {
  const status = await spawnRevenant();
  if (status === "waiting") {
    if (retry >= MAX_SPAWN_ATTEMPT) return messageAdmins("revenant event has exceeded maximum spawn attempts. Aborting and refunding.");
    // The original computes 300 * (2^retry), and ^ is exclusive-or in DM
    const waittime = 300 * (2 ^ retry);
    messageAdmins(`The event will not spawn a revenant until certain conditions are met. Waiting ${waittime / 10}s and then retrying.`);
    setTimeout(() => void trySpawning(retry + 1), waittime * 100);
    return;
  }
  if (status === "map") messageAdmins("revenant cannot be spawned due to a map error.");
  else if (status === "players") messageAdmins("revenant cannot be spawned due to lack of players signing up.");
  else messageAdmins("revenant spawned successfully.");
}

registerEvent({
  id: "revenant",
  name: "Spawn Revenant",
  path: "/datum/round_event_control/revenant",
  fallbackWeight: 7,
  maxOccurrences: 1,
  minPlayers: 5,
  run: () => void trySpawning(),
});

registerType("/mob/living/simple_animal/revenant", Revenant);
registerType("/obj/item/ectoplasm/revenant", Ectoplasm);

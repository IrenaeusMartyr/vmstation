// Guardians and holoparasites. Ported from modules/mob/living/simple_animal/guardian/*.dm and the guardian HUD
// in _onclick/hud/guardian.dm. A spirit bound to its summoner: it hides inside them, manifests to fight,
// can't stray far, passes the damage it takes on to them, and dies with them. Ten kinds, each with a trick.
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Movable, type ThrownThing } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { Effect } from "../effects/effects";
import { beam, type Beam } from "../effects/beam";
import { Living, IncorporealMove } from "./living";
import { Human } from "./human";
import { HostileAnimal } from "./simple";
import { Observer } from "./observer";
import { Structure } from "../objects/structures";
import { pollGhosts } from "../ghost_poll";
import { registerUI } from "../ui";
import { namesFile } from "../strings";
import { log, LogCategory } from "../../log";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { pick, prob, timeText } from "../util";
import { Changeling } from "../antag/changeling";

const e = escapeHtml;
const ICON = "icons/mob/guardian";
const dist = (a: Atom, b: Atom) => (a.z === b.z ? Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) : Infinity);

// ---- names and looks (guardiannaming.dm) ----
interface GuardianLook { theme: string; prefix: string; suffix: string; icon: string; colour: string; stain: boolean }
const LOOKS: Record<string, { prefixes: () => string[]; icon?: string; stain?: boolean; entries: [string, string, string?][] }> = {
  magic: {
    prefixes: () => ["Aries", "Leo", "Sagittarius", "Taurus", "Virgo", "Capricorn", "Gemini", "Libra", "Aquarius", "Cancer", "Scorpio", "Pisces", "Ophiuchus"],
    entries: [["Red", "#E32114", "magicRed"], ["Pink", "#FB5F9B", "magicPink"], ["Orange", "#F3CF24", "magicOrange"], ["Green", "#A4E836", "magicGreen"], ["Blue", "#78C4DB", "magicBlue"]],
  },
  tech: {
    prefixes: () => ["Gallium", "Indium", "Thallium", "Bismuth", "Aluminium", "Mercury", "Iron", "Silver", "Zinc", "Titanium", "Chromium", "Nickel", "Platinum", "Tellurium", "Palladium", "Rhodium", "Cobalt", "Osmium", "Tungsten", "Iridium"],
    entries: [["Rose", "#F62C6B", "techRose"], ["Peony", "#E54750", "techPeony"], ["Lily", "#F6562C", "techLily"], ["Daisy", "#ECCD39", "techDaisy"], ["Zinnia", "#89F62C", "techZinnia"], ["Ivy", "#5DF62C", "techIvy"], ["Iris", "#2CF6B8", "techIris"], ["Petunia", "#51A9D4", "techPetunia"], ["Violet", "#8A347C", "techViolet"], ["Lotus", "#463546", "techLotus"], ["Lilac", "#C7A0F6", "techLilac"], ["Orchid", "#F62CF5", "techOrchid"]],
  },
  carp: {
    prefixes: () => namesFile("carp"),
    icon: "holocarp",
    stain: true,
    entries: [["Sand", "#C2B280"], ["Seashell", "#FFF5EE"], ["Coral", "#FF7F50"], ["Salmon", "#FA8072"], ["Sunset", "#FAD6A5"], ["Riptide", "#89D9C8"], ["Sea Green", "#2E8B57"], ["Ultramarine", "#3F00FF"], ["Cerulean", "#007BA7"], ["Aqua", "#00FFFF"], ["Pale Aqua", "#BCD4E6"], ["Hooker Green", "#49796B"]],
  },
};
function rollLook(theme: string, not?: GuardianLook | null): GuardianLook {
  const t = LOOKS[theme] ?? LOOKS[pick(["magic", "tech", "carp"])];
  const options = t.entries.filter((x) => x[0] !== not?.suffix);
  const [suffix, colour, icon] = pick(options.length ? options : t.entries);
  return { theme: LOOKS[theme] ? theme : "magic", prefix: pick(t.prefixes()), suffix, colour, icon: icon ?? t.icon ?? "magicOrange", stain: !!t.stain };
}

/** GLOB.parasites */
export const parasites = new Set<Guardian>();
export const guardiansOf = (m: Mob) => [...parasites].filter((g) => g.summoner === m && !g.destroyed);

export class Guardian extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/guardian";
  summoner: Living | null = null;
  /** How far from the summoner the spirit can be */
  range = 10;
  /** How much of the damage it takes reaches the summoner */
  harmShare = 0.5;
  manifestCooldown = 0;
  reset = false;
  look: GuardianLook = rollLook("magic");
  hasModes = false;
  playstyle = "<span class='holoparasite bold'>You are a standard Guardian. You shouldn't exist!</span>";
  magicFluff = "";
  techFluff = "";
  carpFluff = "";
  override initialize() {
    super.initialize();
    parasites.add(this);
    this.faction = ["guardian"];
    this.atmosRequirements = null;
    this.minbodytemp = 0;
    this.maxbodytemp = Infinity;
    this.maxHealth = this.health = 1_000_000;
    this.traits.add(Trait.NegatesGravity);
    this.traits.add("flying" as Trait); // Chasms and landmines don't bother a spirit
    this.pulse();
  }
  setTheme(theme: string) {
    this.look = rollLook(theme, this.look);
    this.name = this.realName = `${this.look.prefix} ${this.look.suffix}`;
    this.iconLiving = this.iconDead = this.iconState = this.look.icon;
    this.icon = ICON;
    if (this.look.stain) this.color = this.look.colour;
    if (theme === "carp") {
      this.desc = "A mysterious fish that stands by its charge, ever vigilant.";
      this.attacktext = "bites";
      this.attackSound = "sound/weapons/bite.ogg";
    }
  }
  /** The bind: the summoner gets their side of the actions, we get ours */
  bindTo(summoner: Living) {
    this.summoner = summoner;
    this.forceMove(summoner);
    this.addAction({ id: "guardian_manifest", name: "Manifest", icon: "icons/mob/guardian", state: "manifest", use: () => this.manifest() });
    this.addAction({ id: "guardian_recall", name: "Recall", icon: "icons/mob/guardian", state: "recall", use: () => this.recall() });
    if (this.hasModes) this.addAction({ id: "guardian_mode", name: "Toggle Mode", icon: "icons/mob/guardian", state: "toggle", use: () => this.toggleMode() });
    this.addAction({ id: "guardian_light", name: "Toggle Light", icon: "icons/mob/guardian", state: "light", use: () => this.toggleLight() });
    this.addAction({ id: "guardian_comm", name: "Communicate", icon: "icons/mob/guardian", state: "communicate", use: () => openTalk(this, "guardian") });
    this.addAction({ id: "guardian_type", name: "Check Guardian Type", icon: "icons/mob/guardian", state: "toggle", use: () => this.toChat(this.playstyle) });
    summoner.addAction({ id: "guardian_comm", name: "Communicate", icon: "icons/mob/guardian", state: "communicate", use: () => openTalk(summoner, "summoner") });
    summoner.addAction({ id: "guardian_recall_all", name: "Recall Guardian", icon: "icons/mob/guardian", state: "recall", use: () => guardiansOf(summoner).forEach((g) => g.recall()) });
    summoner.addAction({ id: "guardian_reset", name: "Reset Guardian Player (One Use)", icon: "icons/mob/guardian", state: "toggle", use: () => void resetGuardian(summoner) });
  }
  welcome() {
    const s = this.summoner;
    if (!s) return this.toChat("<span class='holoparasite bold'>For some reason, somehow, you have no summoner. Please report this bug immediately.</span>");
    this.toChat(`<span class='holoparasite'>You are <font color="${this.look.colour}"><b>${e(this.realName)}</b></font>, bound to serve ${e(s.realName)}.</span>`);
    this.toChat("<span class='holoparasite'>You are capable of manifesting or recalling to your master with the buttons on your HUD. You will also find a button to communicate with them privately there.</span>");
    this.toChat(`<span class='holoparasite'>While personally invincible, you will die if ${e(s.realName)} does, and any damage dealt to you will have a portion passed on to them as you feed upon them to sustain yourself.</span>`);
    this.toChat(this.playstyle);
  }
  get deployed() {
    return this.loc !== this.summoner;
  }
  /** The heartbeat: die with the summoner, stay on the leash */
  pulse() {
    if (this.destroyed) return;
    this.addTimer(() => this.pulse(), 10);
    const s = this.summoner;
    if (!s) return;
    if (s.destroyed) {
      this.toChat("<span class='danger'>Your summoner has died!</span>");
      this.visibleMessage(`<span class='danger'><b>${e(this.name)} dies along with its user!</b></span>`);
      return this.vanish();
    }
    if (s.stat === Stat.Dead) {
      const t = s.getTurf();
      if (t) this.forceMove(t);
      this.toChat("<span class='danger'>Your summoner has died!</span>");
      this.visibleMessage(`<span class='danger'><b>${e(this.name)} dies along with its user!</b></span>`);
      s.visibleMessage(`<span class='danger'><b>${e(s.name)}'s body is completely consumed by the strain of sustaining ${e(this.name)}!</b></span>`);
      if (s instanceof Human) for (const i of [...s.contents]) if (i instanceof Item && !i.isType("/obj/item/organ")) {
        s.unequip(i, true);
        if (t) i.forceMove(t);
      }
      s.dust();
      return this.vanish();
    }
    this.tick();
    this.snapback();
  }
  /** Per-second extras for the kinds that need them */
  tick() {}
  vanish() {
    parasites.delete(this);
    this.summoner = null;
    this.death(true);
    if (!this.destroyed) this.qdel();
  }
  snapback(): void {
    const s = this.summoner;
    if (!s || !this.deployed || dist(s.getTurf() ?? s, this) <= this.range) return;
    this.toChat(`<span class='holoparasite'>You moved out of range, and were pulled back! You can only move ${this.range} meters from ${e(s.realName)}!</span>`);
    this.visibleMessage(`<span class='danger'>${e(this.name)} jumps back to its user.</span>`);
    if (!s.loc?.isTurf()) return void this.recall(true);
    const here = this.getTurf();
    if (here) world.spawn("/obj/effect/temp_visual/guardian/phase/out", here);
    this.forceMove(s.getTurf());
    world.spawn("/obj/effect/temp_visual/guardian/phase", s.getTurf()!);
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    this.snapback();
    this.moved();
  }
  moved() {}
  manifest(forced = false) {
    const s = this.summoner;
    if (!s || (!forced && Date.now() < this.manifestCooldown)) return false;
    if (this.loc !== s) return false;
    const t = s.getTurf();
    if (!t) return false;
    this.forceMove(t);
    world.spawn("/obj/effect/temp_visual/guardian/phase", t);
    this.manifestCooldown = Date.now() + 1000;
    this.onManifest();
    return true;
  }
  onManifest() {}
  recall(forced = false) {
    const s = this.summoner;
    if (!s || this.loc === s || (!forced && Date.now() < this.manifestCooldown)) return false;
    const t = this.getTurf();
    if (t) world.spawn("/obj/effect/temp_visual/guardian/phase/out", t);
    this.forceMove(s);
    this.manifestCooldown = Date.now() + 1000;
    this.onRecall();
    return true;
  }
  onRecall() {}
  toggleMode() {
    this.toChat("<span class='danger'><b>You don't have another mode!</b></span>");
  }
  toggleLight() {
    if (this.lightRange < 3) {
      this.toChat("<span class='notice'>You activate your light.</span>");
      this.lightRange = 3;
    } else {
      this.toChat("<span class='notice'>You deactivate your light.</span>");
      this.lightRange = 0;
    }
  }
  matches(m: Atom) {
    return m instanceof Guardian && !!this.summoner && m.summoner === this.summoner;
  }
  // ---- damage: the spirit is invincible, its summoner pays ----
  passOn(amount: number) {
    const s = this.summoner;
    if (!s || amount === 0 || this.loc === s) return 0;
    const dealt = amount * this.harmShare;
    s.adjustBruteLoss(dealt);
    if (dealt > 0) {
      s.toChat(`<span class='danger'><b>Your ${e(this.name)} is under attack! You take damage!</b></span>`);
      s.visibleMessage(`<span class='danger'><b>Blood sprays from ${e(s.name)} as ${e(this.name)} takes damage!</b></span>`);
      if (s.stat === Stat.Unconscious) {
        s.toChat(`<span class='danger'><b>Your body can't take the strain of sustaining ${e(this.name)} in this condition, it begins to fall apart!</b></span>`);
        s.adjustCloneLoss(dealt * 0.5);
      }
      this.damaged(dealt);
    }
    return dealt;
  }
  damaged(_amount: number) {}
  override adjustBruteLoss(amount: number) {
    return this.passOn(amount);
  }
  override adjustFireLoss(amount: number) {
    return this.passOn(amount);
  }
  override adjustToxLoss(amount: number) {
    return this.passOn(amount);
  }
  override adjustOxyLoss() {
    return 0;
  }
  override adjustCloneLoss(amount: number) {
    return this.passOn(amount);
  }
  override adjustStaminaLoss() {
    return 0;
  }
  override exAct(severity: number) {
    if (severity === 1) return this.gib();
    this.adjustBruteLoss(severity === 2 ? 60 : 30);
  }
  override gib() {
    const s = this.summoner;
    if (s) {
      s.toChat(`<span class='danger'><b>Your ${e(this.name)} was blown up!</b></span>`);
      s.gib();
    }
    this.vanish();
  }
  override death(gibbed = false) {
    const s = this.summoner;
    for (const h of [...this.held]) if (h) this.dropItem(h);
    super.death(gibbed);
    if (s && s.stat !== Stat.Dead) {
      s.toChat(`<span class='danger'><b>Your ${e(this.name)} died somehow!</b></span>`);
      s.death();
    }
  }
  override statTabs() {
    const tabs = super.statTabs();
    const s = this.summoner;
    if (s) {
      const pct = s instanceof Human ? Math.round((Math.abs(-100 - s.health) / Math.abs(-100 - s.maxHealth)) * 100) : Math.round((s.health / s.maxHealth) * 100);
      let status = tabs.find((t) => t.name === "Status");
      if (!status) tabs.push((status = { name: "Status", lines: [] }));
      status.lines.push(["Summoner Health", `${pct}%`]);
      if (this.manifestCooldown > Date.now()) status.lines.push(["Manifest/Recall Cooldown Remaining", timeText(this.manifestCooldown - Date.now())]);
    }
    return tabs;
  }
  // ---- attacking ----
  /** AttackingTarget(): returns false if nothing happened */
  strike(t: Atom): boolean {
    if (!this.deployed) {
      this.toChat("<span class='danger'><b>You must be manifested to attack!</b></span>");
      return false;
    }
    if (t instanceof Living) {
      this.attackTarget(t);
      return true;
    }
    return false;
  }
  override unarmedAttackSpecial(t: Atom): boolean {
    if (t === this.summoner && !this.deployed) return true;
    if (!(t instanceof Living)) {
      if (!this.deployed) return true;
      return super.unarmedAttackSpecial(t);
    }
    this.changeNextMove(8);
    this.strike(t);
    return true;
  }
  rangedAttack(_t: Atom) {}
  altClickOn(_t: Atom): boolean {
    return false;
  }
  override aiTick() {}
}

// ---- talking to each other ----
function openTalk(m: Mob, action: string) {
  m.client?.openWindow({ id: "guardiantalk", kind: "textinput", title: action === "guardian" ? "Guardian" : "Message", width: 340, height: 170, data: { ui: "guardian", action, arg: "text", prompt: action === "guardian" ? "Please enter a message to tell your summoner." : "Please enter a message to tell your guardian.", maxLength: 300 } });
}
export function guardianTalk(g: Guardian, text: string) {
  const s = g.summoner;
  text = text.trim().slice(0, 300);
  if (!s || !text) return;
  const msg = `<font color="${g.look.colour}"><b><i>${e(g.name)}:</i></b></font> <span class='holoparasite bold'>${e(text)}</span>`;
  s.toChat(msg);
  for (const p of guardiansOf(s)) p.toChat(msg);
  for (const pl of world.players) if (pl.mob instanceof Observer) pl.mob.toChat(msg);
  log(LogCategory.Say, `GUARDIAN ${g.ckey}/${g.name}: ${text}`);
}
export function summonerTalk(s: Living, text: string) {
  text = text.trim().slice(0, 300);
  if (!text) return;
  const body = `<span class='holoparasite bold'>${e(text)}</span>`;
  s.toChat(`<span class='holoparasite bold'><i>${e(s.name)}:</i> ${body}</span>`);
  for (const g of guardiansOf(s)) g.toChat(`<font color="${g.look.colour}"><b><i>${e(s.name)}:</i></b></font> ${body}`);
  for (const pl of world.players) if (pl.mob instanceof Observer) pl.mob.toChat(`<span class='holoparasite bold'><i>${e(s.name)}:</i> ${body}</span>`);
  log(LogCategory.Say, `GUARDIAN SUMMONER ${s.ckey}/${s.name}: ${text}`);
}
/** Reset Guardian Player: one reroll of the ghost behind each guardian */
async function resetGuardian(s: Living) {
  const candidates = guardiansOf(s).filter((g) => !g.reset);
  if (!candidates.length) return s.removeAction("guardian_reset");
  const g = candidates[0];
  s.toChat(`<span class='holoparasite'>You attempt to reset <font color="${g.look.colour}"><b>${e(g.realName)}</b></font>'s personality...</span>`);
  const ghosts = await pollGhosts(`Do you want to play as ${s.realName}'s ${g.realName}?`, 10);
  const p = ghosts.length ? pick(ghosts) : null;
  if (!p || g.destroyed) return s.toChat(`<span class='holoparasite'>There were no ghosts willing to take control of <font color="${g.look.colour}"><b>${e(g.realName)}</b></font>. Looks like you're stuck with it for now.</span>`);
  g.toChat("<span class='holoparasite'>Your user reset you, and your body was taken over by a ghost. Looks like they weren't happy with your performance.</span>");
  const oldPlayer = [...world.players].find((pl) => pl.mob === g);
  if (oldPlayer) {
    const ghost = world.spawn<Observer>("/mob/dead/observer", g.getTurf());
    oldPlayer.setMob(ghost);
  }
  g.setTheme(g.look.theme);
  p.setMob(g);
  g.reset = true;
  s.toChat(`<span class='holoparasite bold'>Your <font color="${g.look.colour}">${e(g.realName)}</font> has been successfully reset.</span>`);
  g.welcome();
  if (!guardiansOf(s).some((x) => !x.reset)) s.removeAction("guardian_reset");
}

// ---- the kinds ----
export class StandardGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/punch";
  battlecry = "AT";
  override playstyle = "<span class='holoparasite'>As a <b>standard</b> type you have no special abilities, but have a high damage resistance and a powerful attack capable of smashing through walls.</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the Assistant, faceless and generic, but never to be underestimated.</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Standard combat modules loaded. Holoparasite swarm online.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! You caught one! It's really boring and standard. Better punch some walls to ease the tension.</span>";
  override bindTo(s: Living) {
    super.bindTo(s);
    this.addAction({ id: "guardian_battlecry", name: "Set Battlecry", icon: "icons/mob/guardian", state: "communicate", use: () => this.client?.openWindow({ id: "guardiancry", kind: "textinput", title: "Battlecry", width: 320, height: 160, data: { ui: "guardian", action: "battlecry", arg: "text", prompt: "What do you want your battlecry to be? Max length of 6 characters.", maxLength: 6 } }) });
  }
  override strike(t: Atom) {
    if (!super.strike(t)) return false;
    this.say(`${this.battlecry.repeat(10)}!!`);
    for (let i = 0; i < 4; i++) this.playSound(this.attackSound ?? "sound/weapons/punch1.ogg", 50, true, 1);
    return true;
  }
}

export class ChaosGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/fire";
  override harmShare = 0.7;
  override range = 7;
  override playstyle = "<span class='holoparasite'>As a <b>chaos</b> type, you have only light damage resistance, but will ignite any enemy you bump into. In addition, your melee attacks will cause human targets to see everyone as you.</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the Wizard, bringer of endless chaos!</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Crowd control modules activated. Holoparasite swarm online.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! You caught one! OH GOD, EVERYTHING'S ON FIRE. Except you and the fish.</span>";
  override tick() {
    const s = this.summoner;
    if (s) {
      s.extinguish();
      s.adjustFireStacks(-20);
    }
  }
  override strike(t: Atom) {
    if (!super.strike(t)) return false;
    if (t instanceof Human && t !== this.summoner) world.events.emit("guardianDelusion", t, this, 200);
    return true;
  }
  ignite(a: Atom) {
    if (!(a instanceof Living) || a === this.summoner || this.matches(a) || a.fireStacks >= 7) return;
    a.fireStacks = 7;
    a.igniteMob();
  }
  override crossed(thing: Movable, oldLoc: Atom | null) {
    super.crossed(thing, oldLoc);
    if (this.deployed) this.ignite(thing);
  }
  override bumpedBy(thing: Movable) {
    super.bumpedBy(thing);
    if (this.deployed) this.ignite(thing);
  }
  override bump(thing: Atom): boolean {
    const thrown = super.bump(thing);
    if (this.deployed) this.ignite(thing);
    return thrown;
  }
}

export class ProtectorGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/protector";
  override range = 15;
  override harmShare = 0.4;
  override hasModes = true;
  protecting = false;
  override playstyle = "<span class='holoparasite'>As a <b>protector</b> type you cause your summoner to leash to you instead of you leashing to them and have two modes; Combat Mode, where you do and take medium damage, and Protection Mode, where you do and take almost no damage, but move slightly slower.</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the Guardian, a stalwart protector that never leaves the side of its charge.</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Protector modules loaded. Holoparasite swarm online.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! You caught one! Wait, no... it caught you! The fisher has become the fishy.</span>";
  override exAct(severity: number) {
    if (severity === 1) this.adjustBruteLoss(400); // In protection mode this is only 20 damage to the summoner
    else super.exAct(severity);
    if (this.protecting) this.visibleMessage(`<span class='danger'>The explosion glances off ${e(this.name)}'s energy shielding!</span>`);
  }
  override toggleMode() {
    if (Date.now() < this.manifestCooldown) return;
    this.manifestCooldown = Date.now() + 1000;
    this.protecting = !this.protecting;
    this.meleeDamageLower = this.meleeDamageUpper = this.protecting ? 2 : 15;
    this.harmShare = this.protecting ? 0.05 : 0.4;
    this.toChat(`<span class='danger'><b>You switch to ${this.protecting ? "protection" : "combat"} mode.</b></span>`);
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.protecting) o.push({ icon: "icons/effects/effects.dmi", state: "shield-grey", layer: 4.01, color: this.look.colour });
    return o;
  }
  override movementDelay() {
    return super.movementDelay() + (this.protecting ? 1 : 0);
  }
  /** Snap to what? Snap to the guardian! */
  override snapback() {
    const s = this.summoner;
    if (!s || !this.deployed || dist(s.getTurf() ?? s, this) <= this.range) return;
    if (!s.loc?.isTurf()) {
      this.toChat(`<span class='holoparasite'>You moved out of range, and were pulled back! You can only move ${this.range} meters from ${e(s.realName)}!</span>`);
      this.visibleMessage(`<span class='danger'>${e(this.name)} jumps back to its user.</span>`);
      return void this.recall(true);
    }
    s.toChat(`<span class='holoparasite'>You moved out of range, and were pulled back! You can only move ${this.range} meters from <font color="${this.look.colour}"><b>${e(this.realName)}</b></font>!</span>`);
    s.visibleMessage(`<span class='danger'>${e(s.name)} jumps back to their protector.</span>`);
    world.spawn("/obj/effect/temp_visual/guardian/phase/out", s.getTurf()!);
    s.forceMove(this.getTurf());
    world.spawn("/obj/effect/temp_visual/guardian/phase", s.getTurf()!);
  }
}

export class ChargerGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/charger";
  override harmShare = 0.6;
  override rangedCooldownTime = 40;
  charging = false;
  override playstyle = "<span class='holoparasite'>As a <b>charger</b> type you do medium damage, have medium damage resistance, move very fast, and can charge at a location, damaging any target hit and forcing them to drop any items they are holding.</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the Hunter, an alien master of rapid assault.</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Charge modules loaded. Holoparasite swarm online.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! Caught one! It's a charger carp, that likes running at people. But it doesn't have any legs...</span>";
  override movementDelay() {
    return super.movementDelay() - 1;
  }
  override rangedAttack(t: Atom) {
    if (!this.deployed || this.charging || world.time < this.rangedCooldown) return;
    const to = t.getTurf();
    if (!to) return;
    this.visibleMessage(`<span class='danger'><b>${e(this.name)}</b> charges at ${e(t.name)}!</span>`);
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    this.charging = true;
    this.throwAt(to, this.range, 1, this);
    this.addTimer(() => (this.charging = false), 30);
  }
  override moved() {
    if (this.charging) {
      const t = this.getTurf();
      if (t) world.spawn("/obj/effect/temp_visual/decoy/fading", t);
    }
  }
  override snapback() {
    if (!this.charging) super.snapback();
  }
  /** throw_impact(): charging, it slams into whoever it hits, unless they share its summoner or block */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    if (!this.charging) return super.throwImpact(hit, TT);
    if (hit instanceof Living && hit !== this.summoner) {
      let blocked = this.matches(hit);
      if (hit instanceof Human && hit.checkShields(this, 90, e(this.name), "thrown")) blocked = true;
      if (!blocked) {
        hit.dropAllHeld();
        hit.visibleMessage(`<span class='danger'>${e(this.name)} slams into ${e(hit.name)}!</span>`, `<span class='userdanger'>${e(this.name)} slams into you!</span>`, undefined, hit);
        hit.applyDamage(20, "brute");
        hit.getTurf()?.playSound("sound/effects/meteorimpact.ogg", 100, true);
        world.fx({ kind: "shake", duration: 400 }, hit);
      }
    }
    this.charging = false;
    return false;
  }
}

export class AssassinGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/assassin";
  override harmShare = 1;
  override hasModes = true;
  stealthed = false;
  stealthCooldown = 0;
  override playstyle = "<span class='holoparasite'>As an <b>assassin</b> type you do medium damage and have no damage resistance, but can enter stealth, massively increasing the damage of your next attack and causing it to ignore armor. Stealth is broken when you attack or take damage.</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the Space Ninja, a lethal, invisible assassin.</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Assassin modules loaded. Holoparasite swarm online.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! Caught one! It's an assassin carp! Just when you thought it was safe to go back to the water... which is unhelpful, because we're in space.</span>";
  override tick() {
    if (!this.deployed && this.stealthed) this.toggleMode(false);
  }
  /** From stealth the blow ignores armour entirely */
  override attackTarget(t: Living) {
    if (!this.stealthed) return super.attackTarget(t);
    this.doAttackAnimation(t);
    this.changeNextMove(8);
    t.playSound(this.attackSound ?? "sound/weapons/bladeslice.ogg", 25, true);
    t.applyDamage(this.meleeDamageUpper, "brute", this.zoneSelected, 0);
    t.visibleMessage(`<span class='danger'>${e(this.name)} ${e(this.attacktext)} ${e(t.name)}!</span>`, `<span class='userdanger'>${e(this.name)} ${e(this.attacktext)} you!</span>`, undefined, t);
  }
  override strike(t: Atom) {
    if (!super.strike(t)) return false;
    if (this.stealthed) this.toggleMode(true);
    return true;
  }
  override damaged() {
    if (this.stealthed) this.toggleMode(true);
  }
  override onRecall() {
    if (this.stealthed) this.toggleMode(false);
  }
  override toggleMode(forced = false) {
    if (this.stealthed) {
      this.meleeDamageLower = this.meleeDamageUpper = 15;
      this.alpha = 255;
      if (!forced) this.toChat("<span class='danger'><b>You exit stealth.</b></span>");
      else {
        this.visibleMessage(`<span class='danger'>${e(this.name)} suddenly appears!</span>`);
        this.stealthCooldown = Date.now() + 16_000;
        this.manifestCooldown = Date.now() + 4000; // Can't recall for four seconds
      }
      this.stealthed = false;
      return;
    }
    if (Date.now() < this.stealthCooldown) {
      if (!forced) this.toChat(`<span class='danger'><b>You cannot yet enter stealth, wait another ${timeText(this.stealthCooldown - Date.now())}!</b></span>`);
      return;
    }
    if (!this.deployed) return this.toChat("<span class='danger'><b>You have to be manifested to enter stealth!</b></span>");
    this.meleeDamageLower = this.meleeDamageUpper = 50;
    world.spawn("/obj/effect/temp_visual/guardian/phase/out", this.getTurf()!);
    this.alpha = 15;
    if (!forced) this.toChat("<span class='danger'><b>You enter stealth, empowering your next attack.</b></span>");
    this.stealthed = true;
  }
}

/** Objects the explosive guardian has trapped, and by whom */
const bombs = new WeakMap<Atom, ExplosiveGuardian>();
export class ExplosiveGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/bomb";
  override harmShare = 0.6;
  override range = 13;
  bombCooldown = 0;
  override playstyle = "<span class='holoparasite'>As an <b>explosive</b> type, you have moderate close combat abilities, may explosively teleport targets on attack, and are capable of converting nearby items and objects into disguised bombs via alt click.</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the Scientist, master of explosive death.</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Explosive modules active. Holoparasite swarm online.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! Caught one! It's an explosive carp! Boom goes the fishy.</span>";
  override strike(t: Atom) {
    if (!super.strike(t)) return false;
    if (!(t instanceof Living) || !prob(40) || t.anchored || t === this.summoner || this.matches(t)) return true;
    const from = t.getTurf();
    if (from) world.spawn("/obj/effect/temp_visual/guardian/phase/out", from);
    doTeleport(t, t, { precision: 10, channel: TELEPORT_CHANNEL_BLUESPACE });
    const at = t.getTurf();
    if (at) {
      for (const n of world.turfsInRange(at, 1)) for (const l of n.contents) if (l instanceof Living && l !== this && l !== this.summoner && !this.matches(l)) l.applyDamage(15, "brute");
      world.spawn("/obj/effect/temp_visual/explosion", at);
    }
    return true;
  }
  override altClickOn(a: Atom) {
    if (!(a instanceof Movable) || a instanceof Mob) return false;
    if (!this.deployed) return this.toChat("<span class='danger'><b>You must be manifested to create bombs!</b></span>"), true;
    if (!this.adjacent(a)) return false;
    if (Date.now() < this.bombCooldown || this.stat !== Stat.Conscious) return this.toChat("<span class='danger'><b>Your powers are on cooldown! You must wait 20 seconds between bombs.</b></span>"), true;
    this.toChat("<span class='danger'><b>Success! Bomb armed!</b></span>");
    this.bombCooldown = Date.now() + 20_000;
    bombs.set(a, this);
    this.addTimer(() => {
      if (bombs.get(a) !== this) return;
      bombs.delete(a);
      this.toChat("<span class='danger'><b>Failure! Your trap didn't catch anyone this time.</b></span>");
    }, 600);
    return true;
  }
  kaboom(source: Atom, who: Living) {
    if (who === this || who === this.summoner || this.matches(who)) return;
    bombs.delete(source);
    who.toChat(`<span class='danger'><b>${e(source.name)} was boobytrapped!</b></span>`);
    this.toChat(`<span class='danger'><b>Success! Your trap caught ${e(who.name)}</b></span>`);
    const t = source.getTurf();
    if (t) {
      t.playSound("sound/effects/explosion2.ogg", 200, true);
      world.spawn("/obj/effect/temp_visual/explosion", t);
    }
    who.exAct(2);
  }
}
// Touching, bumping or hitting a trapped object sets it off
world.events.on("touched", (target: Atom, user: Mob) => {
  const g = bombs.get(target);
  if (g && user instanceof Living) g.kaboom(target, user);
});
world.events.on("examineExtra", (a: Atom, _user: Mob, out: string[]) => {
  const g = bombs.get(a);
  if (g) out.push(`<span class='holoparasite'>It glows with a strange <font color="${g.look.colour}">light</font>!</span>`);
});

defineType("/obj/effect/ebeam/chain", "/obj/effect/ebeam", { name: "lightning chain" });
export class LightningGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/beam";
  override harmShare = 0.7;
  override range = 7;
  summonerChain: Beam | null = null;
  enemyChains: Beam[] = [];
  successfulShocks = 0;
  override playstyle = "<span class='holoparasite'>As a <b>lightning</b> type, you will apply lightning chains to targets on attack and have a lightning chain to your summoner. Lightning chains will shock anyone near them.</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the Tesla, a shocking, lethal source of power.</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Lightning modules active. Holoparasite swarm online.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! Caught one! It's a lightning carp! Everyone else goes zap zap.</span>";
  override strike(t: Atom) {
    if (!super.strike(t)) return false;
    if (!(t instanceof Living) || t === this.summoner) return true;
    this.enemyChains = this.enemyChains.filter((b) => !b.finished);
    if (this.enemyChains.some((b) => b.target === t)) return true;
    if (this.enemyChains.length > 2) {
      const old = pick(this.enemyChains);
      old.end();
      this.enemyChains = this.enemyChains.filter((b) => b !== old);
    }
    this.enemyChains.push(beam(this, t, `lightning${1 + Math.floor(Math.random() * 12)}`, "icons/effects/effects.dmi", 70, 7, "/obj/effect/ebeam/chain"));
    return true;
  }
  override onManifest() {
    if (this.summoner) this.summonerChain = beam(this, this.summoner, `lightning${1 + Math.floor(Math.random() * 12)}`, "icons/effects/effects.dmi", Infinity, Infinity, "/obj/effect/ebeam/chain");
    const zap = () => {
      if (this.destroyed || !this.deployed) return;
      if (this.successfulShocks > 5) this.successfulShocks = 0;
      if (this.shockAllChains()) this.successfulShocks++;
      this.addTimer(zap, 3);
    };
    this.addTimer(zap, 3);
  }
  override onRecall() {
    this.removeChains();
  }
  override destroy() {
    this.removeChains();
    super.destroy();
  }
  removeChains() {
    this.summonerChain?.end();
    this.summonerChain = null;
    for (const b of this.enemyChains) b.end();
    this.enemyChains = [];
  }
  shockAllChains() {
    let any = false;
    if (this.summoner && (!this.summonerChain || this.summonerChain.finished)) this.summonerChain = beam(this, this.summoner, `lightning${1 + Math.floor(Math.random() * 12)}`, "icons/effects/effects.dmi", Infinity, Infinity, "/obj/effect/ebeam/chain");
    this.enemyChains = this.enemyChains.filter((b) => !b.finished);
    for (const b of [this.summonerChain, ...this.enemyChains]) if (b && this.chainShock(b)) any = true;
    return any;
  }
  /** Everything on or next to the chain (but not at its ends) gets a jolt */
  chainShock(b: Beam) {
    const from = b.origin.getTurf();
    const to = b.target.getTurf();
    if (!from || !to || from.z !== to.z) return false;
    const turfs = new Set<Turf>();
    const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
    for (let i = 0; i <= steps; i++) {
      const t = world.turfAt(Math.round(from.x + ((to.x - from.x) * i) / Math.max(1, steps)), Math.round(from.y + ((to.y - from.y) * i) / Math.max(1, steps)), from.z);
      if (!t) continue;
      turfs.add(t);
      if (t !== from && t !== to) for (const n of world.turfsInRange(t, 1)) turfs.add(n);
    }
    let hit = false;
    for (const t of turfs) for (const l of [...t.contents]) {
      if (!(l instanceof Living) || l.stat === Stat.Dead || l === this || l === this.summoner || this.matches(l)) continue;
      if (this.successfulShocks > 4) {
        l.jitteriness += 1000;
        l.stuttering += 1;
        l.addTimer(() => (l.jitteriness = Math.max(l.jitteriness - 990, 10)), 20);
        l.visibleMessage(`<span class='danger'>${e(l.name)} was shocked by the lightning chain!</span>`, "<span class='userdanger'>You are shocked by the lightning chain!</span>", "<span class='italics'>You hear a heavy electrical crack.</span>", l);
      }
      l.adjustFireLoss(1.2);
      hit = true;
    }
    return hit;
  }
}

export class GuardianSnare extends Effect {
  override type = "/obj/effect/snare";
  spawner: RangedGuardian | null = null;
  override initialize() {
    super.initialize();
    this.invisibility = 101;
  }
  override crossed(thing: Movable) {
    const g = this.spawner;
    if (!(thing instanceof Living) || !g?.summoner || thing === g || g.matches(thing)) return;
    const msg = `<span class='danger'><b>${e(thing.name)} has crossed surveillance snare, ${e(this.name)}.</b></span>`;
    g.summoner.toChat(msg);
    for (const p of guardiansOf(g.summoner)) p.toChat(msg);
  }
}
export class RangedGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/ranged";
  override harmShare = 0.9;
  override range = 13;
  override hasModes = true;
  override projectiletype = "/obj/item/projectile/guardian";
  override projectilesound = "sound/effects/hit_on_shattered_glass.ogg";
  override rangedCooldownTime = 1;
  scouting = false;
  snares: GuardianSnare[] = [];
  override playstyle = "<span class='holoparasite'>As a <b>ranged</b> type, you have only light damage resistance, but are capable of spraying shards of crystal at incredibly high speed. You can also deploy surveillance snares to monitor enemy movement. Finally, you can switch to scout mode, in which you can't attack, but can move without limit.</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the Sentinel, an alien master of ranged combat.</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Ranged combat modules active. Holoparasite swarm online.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! Caught one, it's a ranged carp. This fishy can watch people pee in the ocean.</span>";
  override bindTo(s: Living) {
    super.bindTo(s);
    this.addAction({ id: "guardian_snare", name: "Set Surveillance Snare", icon: "icons/mob/guardian", state: "toggle", use: () => this.setSnare() });
    this.addAction({ id: "guardian_unsnare", name: "Remove Surveillance Snare", icon: "icons/mob/guardian", state: "toggle", use: () => this.client?.openWindow({ id: "picker:unsnare", kind: "picker", title: "Pick which snare to remove", width: 300, height: 260, data: { ui: "guardian", action: "unsnare", arg: "snare", options: this.snares.filter((x) => !x.destroyed).map((x) => ({ id: String(x.id), name: x.name })) } }) });
  }
  override rangedAttack(t: Atom) {
    if (!this.deployed || this.scouting || world.time < this.rangedCooldown) return;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    this.shoot(t);
  }
  override strike(t: Atom) {
    if (this.scouting) return false;
    return super.strike(t);
  }
  override toggleMode() {
    if (this.deployed) return this.toChat("<span class='danger'><b>You have to be recalled to toggle modes!</b></span>");
    this.scouting = !this.scouting;
    this.meleeDamageLower = this.meleeDamageUpper = this.scouting ? 0 : 10;
    this.alpha = this.scouting ? 45 : 255;
    this.range = this.scouting ? 255 : 13;
    this.toChat(`<span class='danger'><b>You switch to ${this.scouting ? "scout" : "combat"} mode.</b></span>`);
  }
  override onManifest() {
    if (this.scouting) this.incorporealMove = IncorporealMove.Basic;
  }
  /** Recall(): to stop scout mode from moving when recalled */
  override onRecall() {
    this.incorporealMove = IncorporealMove.None;
  }
  setSnare() {
    this.snares = this.snares.filter((x) => !x.destroyed);
    if (this.snares.length >= 6) return this.toChat("<span class='danger'><b>You have too many snares deployed. Remove some first.</b></span>");
    const t = this.getTurf();
    if (!t) return;
    const s = world.spawn<GuardianSnare>("/obj/effect/snare", t);
    s.spawner = this;
    s.name = `${t.area.name} snare (${1 + Math.floor(Math.random() * 1000)})`;
    this.snares.push(s);
    this.toChat("<span class='danger'><b>Surveillance snare deployed!</b></span>");
  }
  override toggleLight() {
    // Night vision instead of a light
    this.seeInDark = this.seeInDark >= 8 ? 2 : 8;
    this.toChat(`<span class='notice'>You ${this.seeInDark >= 8 ? "activate" : "deactivate"} your night vision.</span>`);
  }
}

export class ReceivingPad extends Structure {
  override type = "/obj/structure/receiving_pad";
  override density = false;
  disappear() {
    this.visibleMessage(`${e(this.name)} vanishes!`);
    this.qdel();
  }
}
export class SupportGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/healer";
  override harmShare = 0.7;
  override hasModes = true;
  healing = false;
  beacon: ReceivingPad | null = null;
  beaconCooldown = 0;
  override playstyle = "<span class='holoparasite'>As a <b>support</b> type, you may toggle your basic attacks to a healing mode. In addition, Alt-Clicking on an adjacent object or mob will warp them to your bluespace beacon after a short delay.</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the CMO, a potent force of life... and death.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! You caught a support carp. It's a kleptocarp!</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Support modules active. Holoparasite swarm online.</span>";
  override bindTo(s: Living) {
    super.bindTo(s);
    this.addAction({ id: "guardian_beacon", name: "Place Bluespace Beacon", icon: "icons/mob/guardian", state: "toggle", use: () => this.placeBeacon() });
    world.events.emit("grantHud", this, "medical");
  }
  override strike(t: Atom) {
    if (!this.healing) return super.strike(t);
    if (!this.deployed) return false;
    if (!(t instanceof Living)) return false;
    this.changeNextMove(8);
    t.adjustBruteLoss(-5, false);
    t.adjustFireLoss(-5, false);
    t.adjustOxyLoss(-5, false);
    t.adjustToxLoss(-5, false);
    t.updateHealth();
    world.spawn("/obj/effect/temp_visual/heal", t.getTurf()!, { color: this.look.colour });
    t.visibleMessage(`<span class='notice'>${e(this.name)} heals ${e(t.name)}.</span>`);
    return true;
  }
  override toggleMode() {
    if (this.deployed) return this.toChat("<span class='danger'><b>You have to be recalled to toggle modes!</b></span>");
    this.healing = !this.healing;
    this.harmShare = this.healing ? 1 : 0.7;
    this.meleeDamageLower = this.meleeDamageUpper = this.healing ? 0 : 15;
    this.toChat(`<span class='danger'><b>You switch to ${this.healing ? "healing" : "combat"} mode.</b></span>`);
  }
  override movementDelay() {
    return super.movementDelay() + (this.healing ? 1 : 0);
  }
  placeBeacon() {
    if (Date.now() < this.beaconCooldown) return this.toChat("<span class='danger'><b>Your power is on cooldown. You must wait five minutes between placing beacons.</b></span>");
    const t = this.getTurf();
    if (!t || !t.isType("/turf/open/floor")) return;
    this.beacon?.disappear();
    this.beacon = world.spawn<ReceivingPad>("/obj/structure/receiving_pad", t);
    this.beacon.color = this.look.colour;
    this.toChat("<span class='danger'><b>Beacon placed! You may now warp targets and objects to it, including your user, via Alt+Click.</b></span>");
    this.beaconCooldown = Date.now() + 300_000;
  }
  override altClickOn(a: Atom) {
    if (!(a instanceof Movable)) return false;
    void this.warp(a);
    return true;
  }
  async warp(a: Movable) {
    if (!this.deployed) return this.toChat("<span class='danger'><b>You must be manifested to warp a target!</b></span>");
    if (!this.beacon || this.beacon.destroyed) return this.toChat("<span class='danger'><b>You need a beacon placed to warp things!</b></span>");
    if (!this.adjacent(a)) return this.toChat("<span class='danger'><b>You must be adjacent to your target!</b></span>");
    if (a.anchored) return this.toChat("<span class='danger'><b>Your target cannot be anchored!</b></span>");
    const t = a.getTurf()!;
    if (this.beacon.z !== t.z) return this.toChat("<span class='danger'><b>The beacon is too far away to warp to!</b></span>");
    this.toChat(`<span class='danger'><b>You begin to warp ${e(a.name)}.</b></span>`);
    a.visibleMessage(`<span class='danger'>${e(a.name)} starts to glow faintly!</span>`, "<span class='userdanger'>You start to faintly glow, and you feel strangely weightless!</span>");
    this.doAttackAnimation(a);
    if (!(await this.doAfter(60, a))) return this.toChat("<span class='danger'><b>You need to hold still!</b></span>");
    if (!this.beacon || this.beacon.destroyed) return;
    world.spawn("/obj/effect/temp_visual/guardian/phase/out", t);
    if (a instanceof Living) a.flashAct();
    a.visibleMessage(`<span class='danger'>${e(a.name)} disappears in a flash of light!</span>`, "<span class='userdanger'>Your vision is obscured by a flash of light!</span>");
    doTeleport(a, this.beacon, { channel: TELEPORT_CHANNEL_BLUESPACE });
    world.spawn("/obj/effect/temp_visual/guardian/phase", a.getTurf()!);
  }
}

/** Heavy gravity from the gravitokinetic guardian: who's affected, and how strongly */
export const heavyGravity = new Map<Atom, { by: GravitokineticGuardian; level: number }>();
export class GravitokineticGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/gravitokinetic";
  override harmShare = 0.75;
  gravityRange = 10;
  override playstyle = "<span class='holoparasite'>As a <b>gravitokinetic</b> type, you can alt click to make the gravity on the ground stronger, and punching applies this effect to a target.</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the Singularity, an anomalous force of terror.</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Gravitokinetic modules loaded. Holoparasite swarm online.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! Caught one! It's a gravitokinetic carp! Now do you understand the gravity of the situation?</span>";
  override strike(t: Atom) {
    if (!super.strike(t)) return false;
    if (t instanceof Living && t !== this) {
      this.toChat(`<span class='danger'><b>Your punch has applied heavy gravity to ${e(t.name)}!</b></span>`);
      this.addGravity(t, 2);
      t.toChat("<span class='userdanger'>Everything feels really heavy!</span>");
    }
    return true;
  }
  override altClickOn(a: Atom) {
    if (!a.isTurf() || !a.isType("/turf/open") || !this.deployed || this.stat === Stat.Dead || !this.adjacent(a) || this.incapacitated()) return false;
    if (a.isType("/turf/open/space")) return this.toChat("<span class='warning'>You cannot add gravity to space!</span>"), true;
    this.visibleMessage(`<span class='danger'>${e(this.name)} slams their fist into the ${e(a.name)}!</span>`, `<span class='notice'>You modify the gravity of the ${e(a.name)}.</span>`);
    this.doAttackAnimation(a);
    this.addGravity(a, 4);
    return true;
  }
  addGravity(a: Atom, level: number) {
    heavyGravity.set(a, { by: this, level });
    this.playSound("sound/effects/gravhit.ogg", 100, true);
  }
  releaseAll() {
    for (const [a, g] of [...heavyGravity]) if (g.by === this) heavyGravity.delete(a);
  }
  override onRecall() {
    this.toChat("<span class='danger'><b>You have released your gravitokinetic powers!</b></span>");
    this.releaseAll();
  }
  override death(gibbed = false) {
    this.releaseAll();
    super.death(gibbed);
  }
  override moved() {
    for (const [a, g] of [...heavyGravity]) if (g.by === this && dist(this, a) > this.gravityRange) heavyGravity.delete(a);
  }
}
/** forced_gravity: heavier gravity is slower going, on you or underfoot */
world.events.on("humanMovementDelay", (h: Human, out: { delay: number }) => {
  if (!heavyGravity.size) return;
  for (const a of [h, h.getTurf()]) {
    const g = a && heavyGravity.get(a);
    if (!g) continue;
    if (g.by.destroyed || dist(g.by, a) > g.by.gravityRange) {
      heavyGravity.delete(a);
      continue;
    }
    out.delay += g.level - 1;
  }
});

export class DextrousGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/dextrous";
  override harmShare = 0.75;
  override dextrous = true;
  override playstyle = "<span class='holoparasite'>As a <b>dextrous</b> type you can hold items, store an item within yourself, and have medium damage resistance, but do low damage on attacks. Recalling and leashing will force you to drop unstored items!</span>";
  override magicFluff = "<span class='holoparasite'>..And draw the Drone, a dextrous master of construction and repair.</span>";
  override techFluff = "<span class='holoparasite'>Boot sequence complete. Dextrous combat modules loaded. Holoparasite swarm online.</span>";
  override carpFluff = "<span class='holoparasite'>CARP CARP CARP! You caught one! It can hold stuff in its fins, sort of.</span>";
  override recall(forced = false) {
    if (!this.summoner || this.loc === this.summoner || (!forced && Date.now() < this.manifestCooldown)) return false;
    this.dropAllHeld();
    return super.recall(forced);
  }
  override snapback() {
    const s = this.summoner;
    if (s && this.deployed && dist(s.getTurf() ?? s, this) > this.range) this.dropAllHeld();
    super.snapback();
  }
}

// ---- making one: the tarot deck and the holoparasite injector ----
export const GUARDIAN_KINDS: Record<string, string> = {
  Assassin: "/mob/living/simple_animal/hostile/guardian/assassin",
  Chaos: "/mob/living/simple_animal/hostile/guardian/fire",
  Charger: "/mob/living/simple_animal/hostile/guardian/charger",
  Dextrous: "/mob/living/simple_animal/hostile/guardian/dextrous",
  Explosive: "/mob/living/simple_animal/hostile/guardian/bomb",
  Lightning: "/mob/living/simple_animal/hostile/guardian/beam",
  Protector: "/mob/living/simple_animal/hostile/guardian/protector",
  Ranged: "/mob/living/simple_animal/hostile/guardian/ranged",
  Standard: "/mob/living/simple_animal/hostile/guardian/punch",
  Support: "/mob/living/simple_animal/hostile/guardian/healer",
  Gravitokinetic: "/mob/living/simple_animal/hostile/guardian/gravitokinetic",
};
export class GuardianCreator extends Item {
  override type = "/obj/item/guardiancreator";
  used = false;
  theme = "magic";
  mobName = "Guardian Spirit";
  useMessage = "<span class='holoparasite'>You shuffle the deck...</span>";
  usedMessage = "<span class='holoparasite'>All the cards seem to be blank now.</span>";
  failureMessage = "<span class='holoparasite bold'>..And draw a card! It's...blank? Maybe you should try again later.</span>";
  lingFailure = "<span class='holoparasite bold'>The deck refuses to respond to a souless creature such as you.</span>";
  possible = ["Assassin", "Chaos", "Charger", "Explosive", "Lightning", "Protector", "Ranged", "Standard", "Support", "Gravitokinetic"];
  random = true;
  allowMultiple = false;
  allowLing = true;
  private pendingKey: unknown = null;
  override async attackSelf(user: Mob) {
    if (!(user instanceof Living)) return;
    if (user instanceof Guardian) return user.toChat(`<span class='holoparasite'>${e(this.mobName)} chains are not allowed.</span>`);
    if (guardiansOf(user).length && !this.allowMultiple) return user.toChat(`<span class='holoparasite'>You already have a ${e(this.mobName)}!</span>`);
    if (user instanceof Human && !!user.mind?.hasAntagDatum(Changeling) && !this.allowLing) return user.toChat(this.lingFailure);
    if (this.used) return user.toChat(this.usedMessage);
    this.used = true;
    user.toChat(this.useMessage);
    const ghosts = await pollGhosts(`Do you want to play as the ${this.mobName} of ${user.realName}?`, 10);
    const p = ghosts.length ? pick(ghosts) : null;
    if (!p || this.destroyed) {
      user.toChat(this.failureMessage);
      this.used = false;
      return;
    }
    if (this.random) return this.spawnGuardian(user, p, pick(this.possible));
    this.pendingKey = p;
    user.client?.openWindow({ id: "picker:guardiantype", kind: "picker", title: `Pick the type of ${this.mobName}`, width: 300, height: 360, data: { ui: "guardian", action: "pick", arg: "kind", extra: { creator: this.id }, options: this.possible.map((k) => ({ id: k, name: k })) } });
  }
  pick(user: Living, kind: string | null) {
    const p = this.pendingKey as import("../../net/player").Player | null;
    this.pendingKey = null;
    if (!p || !kind || !this.possible.includes(kind)) {
      user.toChat(this.failureMessage);
      this.used = false;
      return;
    }
    this.spawnGuardian(user, p, kind);
  }
  spawnGuardian(user: Living, p: import("../../net/player").Player | null, kind: string) {
    if (guardiansOf(user).length && !this.allowMultiple) {
      user.toChat(`<span class='holoparasite'>You already have a ${e(this.mobName)}!</span>`);
      this.used = false;
      return null;
    }
    const g = world.spawn<Guardian>(GUARDIAN_KINDS[kind] ?? GUARDIAN_KINDS.Standard, user.getTurf());
    g.setTheme(this.theme);
    g.bindTo(user);
    if (p) {
      p.setMob(g);
    }
    g.welcome();
    log(LogCategory.Game, `${user.ckey} has summoned ${g.ckey}, a ${kind} holoparasite`);
    const fluff = this.theme === "tech" ? g.techFluff : this.theme === "carp" ? g.carpFluff : g.magicFluff;
    if (fluff) user.toChat(fluff);
    const verb = this.theme === "tech" ? "is now online" : this.theme === "carp" ? "has been caught" : "has been summoned";
    user.toChat(`<span class='holoparasite'><font color="${g.look.colour}"><b>${e(g.realName)}</b></font> ${verb}!</span>`);
    return g;
  }
}
const creator = (path: string, opts: Partial<GuardianCreator>) => {
  class Variant extends GuardianCreator {
    override type = path;
  }
  Object.assign(Variant.prototype, opts);
  return Variant;
};
const ALL_BUT_DEX = ["Assassin", "Chaos", "Charger", "Explosive", "Lightning", "Protector", "Ranged", "Standard", "Support", "Gravitokinetic"];
const WITH_DEX = ["Assassin", "Chaos", "Charger", "Dextrous", "Explosive", "Lightning", "Protector", "Ranged", "Standard", "Support", "Gravitokinetic"];
const TECH = { theme: "tech", mobName: "Holoparasite", useMessage: "<span class='holoparasite'>You start to power on the injector...</span>", usedMessage: "<span class='holoparasite'>The injector has already been used.</span>", failureMessage: "<span class='holoparasite bold'>...ERROR. BOOT SEQUENCE ABORTED. AI FAILED TO INTIALIZE. PLEASE CONTACT SUPPORT OR TRY AGAIN LATER.</span>", lingFailure: "<span class='holoparasite bold'>The holoparasites recoil in horror. They want nothing to do with a creature like you.</span>" };
registerType("/obj/item/guardiancreator", GuardianCreator);
registerType("/obj/item/guardiancreator/choose", creator("/obj/item/guardiancreator/choose", { random: false, possible: ALL_BUT_DEX }));
registerType("/obj/item/guardiancreator/choose/dextrous", creator("/obj/item/guardiancreator/choose/dextrous", { random: false, possible: WITH_DEX }));
registerType("/obj/item/guardiancreator/choose/wizard", creator("/obj/item/guardiancreator/choose/wizard", { random: false, allowMultiple: true, possible: ["Assassin", "Chaos", "Charger", "Dextrous", "Explosive", "Lightning", "Protector", "Ranged", "Standard", "Gravitokinetic"] }));
registerType("/obj/item/guardiancreator/tech", creator("/obj/item/guardiancreator/tech", { ...TECH }));
registerType("/obj/item/guardiancreator/tech/choose", creator("/obj/item/guardiancreator/tech/choose", { ...TECH, random: false, possible: ALL_BUT_DEX }));
registerType("/obj/item/guardiancreator/tech/choose/traitor", creator("/obj/item/guardiancreator/tech/choose/traitor", { ...TECH, random: false, possible: ALL_BUT_DEX }));
registerType("/obj/item/guardiancreator/tech/choose/dextrous", creator("/obj/item/guardiancreator/tech/choose/dextrous", { ...TECH, random: false, possible: WITH_DEX }));

registerUI("guardian", (p, action, params) => {
  const m = p.mob;
  if (!m) return;
  const text = String(params.text ?? "");
  if (action === "guardian" && m instanceof Guardian) return guardianTalk(m, text);
  if (action === "summoner" && m instanceof Living) return summonerTalk(m, text);
  if (action === "battlecry" && m instanceof StandardGuardian && text.trim()) return void (m.battlecry = text.trim().slice(0, 6));
  if (action === "unsnare" && m instanceof RangedGuardian) {
    const s = m.snares.find((x) => String(x.id) === String(params.snare));
    if (s) {
      m.snares = m.snares.filter((x) => x !== s);
      s.qdel();
      m.toChat("<span class='danger'><b>Snare disarmed.</b></span>");
    }
    return;
  }
  if (action === "pick" && m instanceof Living) {
    const c = world.get(Number(params.creator));
    if (c instanceof GuardianCreator) c.pick(m, params.kind ? String(params.kind) : null);
  }
});

registerType("/mob/living/simple_animal/hostile/guardian", Guardian);
registerType("/mob/living/simple_animal/hostile/guardian/punch", StandardGuardian);
registerType("/mob/living/simple_animal/hostile/guardian/fire", ChaosGuardian);
registerType("/mob/living/simple_animal/hostile/guardian/protector", ProtectorGuardian);
registerType("/mob/living/simple_animal/hostile/guardian/charger", ChargerGuardian);
registerType("/mob/living/simple_animal/hostile/guardian/assassin", AssassinGuardian);
registerType("/mob/living/simple_animal/hostile/guardian/bomb", ExplosiveGuardian);
registerType("/mob/living/simple_animal/hostile/guardian/beam", LightningGuardian);
registerType("/mob/living/simple_animal/hostile/guardian/ranged", RangedGuardian);
registerType("/mob/living/simple_animal/hostile/guardian/healer", SupportGuardian);
registerType("/mob/living/simple_animal/hostile/guardian/gravitokinetic", GravitokineticGuardian);
registerType("/mob/living/simple_animal/hostile/guardian/dextrous", DextrousGuardian);
registerType("/obj/effect/snare", GuardianSnare);
registerType("/obj/structure/receiving_pad", ReceivingPad);

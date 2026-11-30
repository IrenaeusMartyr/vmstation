// The revenant. Ported from modules/antagonists/revenant/*.dm: an invisible, incorporeal spirit that drifts
// through walls and feeds on the souls of the dying and the dead. Essence is both its health and its mana;
// stolen essence unlocks its powers (Defile, Overload Lights, Malfunction, Blight), but using them or feeding
// reveals it, and only then can it be hurt. A chaplain's null rod suppresses it. When it dies it leaves
// ectoplasm behind, which reforms into it a minute later unless someone scatters it
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob, type MobAction } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { SimpleAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Light } from "../machinery/lights";
import { registerUI } from "../ui";
import { registerEvent } from "../events/events";
import { registerDisease, infect, diseasesOf } from "../disease/disease";
import { doSparks } from "../effects/effects";
import { pick, prob, rand } from "../util";
import { log, LogCategory } from "../../log";
import { dirOffset } from "@vmstation/shared";

const e = escapeHtml;
const INVISIBILITY_REVENANT = 50;

// ---- a ghost poll: "do you want to be X?" with a volunteer link, then pick one ----
const polls = new Map<number, Set<import("../../net/player").Player>>();
let nextPoll = 1;
export function pollGhosts(question: string, seconds = 30): Promise<import("../../net/player").Player[]> {
  const id = nextPoll++;
  polls.set(id, new Set());
  for (const p of world.players) if (p.mob instanceof Observer) p.toChat(`<span class='ghostalert'>${e(question)} <a href='#' data-action='ui' data-ui='ghostpoll' data-act='volunteer' data-poll='${id}'>(Volunteer)</a></span>`);
  return new Promise((resolve) => setTimeout(() => {
    const out = [...(polls.get(id) ?? [])].filter((p) => p.mob instanceof Observer);
    polls.delete(id);
    resolve(out);
  }, seconds * 1000));
}
registerUI("ghostpoll", (p, action, params) => {
  const set = polls.get(Number(params.poll));
  if (action !== "volunteer" || !set) return p.toChat("<span class='warning'>Too late.</span>");
  if (!(p.mob instanceof Observer)) return;
  set.add(p);
  p.toChat("<span class='notice'>You have volunteered.</span>");
});

// ---- the revenant ----
export class Revenant extends SimpleAnimal {
  override type = "/mob/living/simple_animal/revenant";
  essence = 75;
  essenceRegenCap = 75;
  essenceRegenerating = true;
  essenceRegenAmount = 5;
  essenceAccumulated = 0;
  essenceExcess = 0;
  revealed = false;
  unrevealTime = 0;
  unstunTime = 0;
  inhibited = false;
  draining = false;
  drained = new WeakSet<Mob>();
  perfectSouls = 0;
  stasis = false;
  unlocked = new Set<string>();
  cooldowns = new Map<string, number>();
  iconIdle = "revenant_idle";
  iconReveal = "revenant_revealed";
  iconStun = "revenant_stun";
  iconDrain = "revenant_draining";
  override initialize() {
    super.initialize();
    this.invisibility = INVISIBILITY_REVENANT;
    this.density = false;
    this.seeInvisible = INVISIBILITY_REVENANT;
    this.name = `${pick(["spiteful", "indignant", "malevolent", "vengeful", "accursed", "furious"])} ${pick(["ghost", "spirit", "spectre", "phantom", "wraith", "banshee"])}`;
    this.actions.push(
      revAction("transmit", "Revenant Transmit", "r_transmit", (m) => m.client?.openWindow({ id: "revtransmit", kind: "textinput", title: "Transmit", width: 340, height: 180, data: { ui: "revenant", action: "transmit", arg: "text", prompt: "What do you wish to tell someone nearby? (they're chosen at random from those in view)", maxLength: 256 } })),
      ...ABILITIES.map((a) => revAction(a.id, `${a.name} (${a.unlock}SE)`, a.icon, (m) => void (m as Revenant).useAbility(a))),
    );
  }
  get stunned() {
    return this.unstunTime > world.time;
  }
  /** Incorporeal: through walls and everything, unless revealed or stunned */
  override relayMove(dir: number) {
    if (this.stasis || this.stunned) return;
    if (this.revealed) return super.relayMove(dir);
    const t = this.getTurf();
    if (!t) return;
    const [dx, dy] = dirOffset(dir);
    const dest = world.turfAt(t.x + dx, t.y + dy, t.z);
    this.dir = dir;
    // Blessed (holy water) floors keep it out
    if (!dest || (dest as typeof dest & { blessed?: boolean }).blessed) return;
    this.glideMs = 100;
    this.setLoc(dest, true);
  }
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
      this.toChat("<span class='revenboldnotice'>You can move again!</span>");
    }
    if (this.essenceRegenerating && !this.inhibited && this.essence < this.essenceRegenCap) this.essence = Math.min(this.essenceRegenCap, this.essence + this.essenceRegenAmount);
    this.updateSpookyIcon();
    this.updateHud();
  }
  override aiTick() {}
  updateSpookyIcon() {
    this.iconState = !this.revealed ? this.iconIdle : this.stunned ? (this.draining ? this.iconDrain : this.iconStun) : this.iconReveal;
  }
  reveal(ds: number) {
    if (ds <= 0) return;
    this.revealed = true;
    this.invisibility = 0;
    this.toChat(this.unrevealTime ? "<span class='revenwarning'>You have been revealed!</span>" : "<span class='revendanger'>You have been revealed!</span>");
    this.unrevealTime = (this.unrevealTime || world.time) + ds;
    this.updateSpookyIcon();
  }
  override stun(ds: number) {
    if (ds <= 0) return;
    this.toChat(this.unstunTime ? "<span class='revenwarning'>You cannot move!</span>" : "<span class='revendanger'>You cannot move!</span>");
    this.unstunTime = Math.max(this.unstunTime, world.time) + ds;
    this.updateSpookyIcon();
  }
  /** Essence is health: only real damage while revealed counts */
  hurt(amount: number, forced = false) {
    if (!forced && !this.revealed) return 0;
    this.essence = Math.max(0, this.essence - amount);
    if (!this.essence) this.death();
    return amount;
  }
  override adjustBruteLoss(amount: number) {
    return amount > 0 ? this.hurt(amount) : 0;
  }
  override adjustFireLoss(amount: number) {
    return amount > 0 ? this.hurt(amount) : 0;
  }
  override updateHealth() {
    this.health = this.essence;
  }
  override gib() {
    this.death();
  }
  /** Projectiles pass through it unless it's revealed */
  projectilesPassThrough() {
    return !this.revealed || this.stasis;
  }
  override attackBy(item: Item, user: Mob) {
    const r = super.attackBy(item, user);
    if (item.isType("/obj/item/nullrod")) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} violently flinches!</span>`, `<span class='revendanger'>As ${e(item.name)} passes through you, you feel your essence draining away!</span>`);
      this.hurt(25);
      this.inhibited = true;
      this.addTimer(() => (this.inhibited = false), 30);
    }
    return r;
  }
  changeEssence(amount: number, silent = false, source: Atom | null = null) {
    if (this.essence + amount < 0) return false;
    this.essence += amount;
    if (amount > 0) {
      this.essenceAccumulated += amount;
      this.essenceExcess += amount;
    }
    if (!silent) this.toChat(amount > 0 ? `<span class='revennotice'>Gained ${amount}E${source ? ` from ${e(source.name)}` : ""}.</span>` : `<span class='revenminor'>Lost ${-amount}E${source ? ` from ${e(source.name)}` : ""}.</span>`);
    return true;
  }
  castCheck(cost: number) {
    const t = this.getTurf();
    if (!t || t.density) return this.toChat("<span class='revenwarning'>You cannot use abilities from inside of a wall.</span>"), false;
    if (t.contents.some((c) => c.density && c !== this)) return this.toChat("<span class='revenwarning'>You cannot use abilities inside of a dense object.</span>"), false;
    if (this.inhibited) return this.toChat("<span class='revenwarning'>Your powers have been suppressed by nulling energy!</span>"), false;
    if (!this.changeEssence(cost, true)) return this.toChat("<span class='revenwarning'>You lack the essence to use that ability.</span>"), false;
    return true;
  }
  /** Harvest(): feel out the soul, then siphon it. The longer and more alive it is, the more essence */
  async harvest(target: Human) {
    if (!this.castCheck(0)) return;
    if (this.draining) return this.toChat("<span class='revenwarning'>You are already siphoning the essence of a soul!</span>");
    if (this.drained.has(target)) return this.toChat(`<span class='revenwarning'>${e(target.name)}'s soul is dead and empty.</span>`);
    if ((target.stat as Stat) === Stat.Conscious) {
      this.toChat("<span class='revennotice'>Their soul is too strong to harvest.</span>");
      if (prob(10)) target.toChat("You feel as if you are being watched.");
      return;
    }
    this.faceAtom(target);
    this.draining = true;
    let drained = rand(15, 20);
    const stop = () => {
      this.draining = false;
    };
    this.toChat(`<span class='revennotice'>You search for the soul of ${e(target.name)}.</span>`);
    if (!(await this.doAfter(rand(10, 20), target, { needHands: false }))) return stop();
    if (target.ckey) {
      this.toChat("<span class='revennotice'>Their soul burns with intelligence.</span>");
      drained += rand(20, 30);
    }
    if (target.stat !== Stat.Dead) {
      this.toChat("<span class='revennotice'>Their soul blazes with life!</span>");
      drained += rand(40, 50);
    } else this.toChat("<span class='revennotice'>Their soul is weak and faltering.</span>");
    if (!(await this.doAfter(rand(15, 20), target, { needHands: false }))) return stop();
    this.toChat(drained < 30 ? `<span class='revennotice'>${e(target.name)} will not yield much essence. Still, every bit counts.</span>` : drained < 70 ? `<span class='revennotice'>${e(target.name)} will yield an average amount of essence.</span>` : drained < 90 ? `<span class='revenboldnotice'>Such a feast! ${e(target.name)} will yield much essence to you.</span>` : `<span class='revenbignotice'>Ah, the perfect soul. ${e(target.name)} will yield massive amounts of essence to you.</span>`);
    if (!(await this.doAfter(rand(15, 25), target, { needHands: false }))) return stop();
    if ((target.stat as Stat) === Stat.Conscious) {
      this.toChat("<span class='revenwarning'>They're now powerful enough to fight off your draining.</span>");
      target.toChat("<span class='boldannounce'>You feel something tugging across your body before subsiding.</span>");
      return stop();
    }
    this.toChat(`<span class='revenminor'>You begin siphoning essence from ${e(target.name)}'s soul.</span>`);
    if (target.stat !== Stat.Dead) target.toChat("<span class='warning'>You feel a horribly unpleasant draining sensation as your grip on life weakens...</span>");
    this.reveal(46);
    this.stun(46);
    target.visibleMessage(`<span class='warning'>${e(target.name)} suddenly rises slightly into the air, their skin turning an ashy gray.</span>`);
    if (await this.doAfter(46, target, { needHands: false })) {
      this.changeEssence(drained, false, target);
      if (drained <= 90 && target.stat !== Stat.Dead) {
        this.essenceRegenCap += 5;
        this.toChat(`<span class='revenboldnotice'>The absorption of ${e(target.name)}'s living soul has increased your maximum essence level. Your new maximum essence is ${this.essenceRegenCap}.</span>`);
      }
      if (drained > 90) {
        this.essenceRegenCap += 15;
        this.perfectSouls++;
        this.toChat(`<span class='revenboldnotice'>The perfection of ${e(target.name)}'s soul has increased your maximum essence level. Your new maximum essence is ${this.essenceRegenCap}.</span>`);
      }
      this.toChat(`<span class='revennotice'>${e(target.name)}'s soul has been considerably weakened and will yield no more essence for the time being.</span>`);
      target.visibleMessage(`<span class='warning'>${e(target.name)} slumps onto the ground.</span>`, "<span class='revenwarning'>Violets lights, dancing in your vision, getting clo--</span>");
      this.drained.add(target);
      target.death();
      log(LogCategory.Attack, `${this.ckey}/${this.name} (revenant) harvested ${target.ckey ?? "npc"}/${target.realName}`);
    } else this.toChat(`<span class='revenwarning'>${e(target.name)} has been drawn out of your grasp. The link has been broken.</span>`);
    stop();
  }
  useAbility(a: Ability) {
    if (this.stasis || this.stat === Stat.Dead) return;
    if ((this.cooldowns.get(a.id) ?? 0) > world.time) return this.toChat(`<span class='revenwarning'>${a.name} is still recharging!</span>`);
    if (!this.unlocked.has(a.id)) {
      if (this.essenceExcess < a.unlock) return this.toChat(`<span class='revenwarning'>You don't have enough stolen essence to unlock ${a.name}. (${a.unlock}SE)</span>`);
      if (!this.castCheck(0)) return;
      this.essenceExcess -= a.unlock;
      this.unlocked.add(a.id);
      this.toChat(`<span class='revennotice'>You have unlocked ${a.name}!</span>`);
      const act = this.actions.find((x) => x.id === a.id);
      if (act) act.name = `${a.name} (${a.cast}E)`;
      this.updateHud();
      return;
    }
    if (this.essence <= a.cast) return this.toChat("<span class='revenwarning'>You lack the essence to use that ability.</span>");
    if (!this.castCheck(-a.cast)) return;
    this.cooldowns.set(a.id, world.time + a.cooldown);
    this.reveal(a.reveal);
    this.stun(a.stun);
    const turfs = [...world.turfsInRange(this, a.range)];
    a.cast_(this, turfs);
  }
  override death(gibbed = false) {
    if (!this.revealed || this.stasis) return;
    this.stasis = true;
    this.toChat(`<span class='revendanger'>NO! No... it's too late, you can feel your essence ${pick(["breaking apart", "drifting away"])}...</span>`);
    this.invisibility = 0;
    this.playSound("sound/effects/screech.ogg", 100, true);
    this.visibleMessage(`<span class='warning'>${e(this.name)} lets out a waning screech as violet mist swirls around its dissolving body!</span>`);
    this.iconState = this.iconDrain;
    this.addTimer(() => {
      this.visibleMessage(`<span class='danger'>${e(this.name)}'s body breaks apart into a fine pile of blue dust.</span>`);
      const ecto = world.spawn<Ectoplasm>("/obj/item/ectoplasm/revenant", this.getTurf());
      ecto.essence = Math.max(this.essenceRegenCap - 15 * this.perfectSouls, 75);
      ecto.oldCkey = this.ckey;
      ecto.revenant = this;
      this.invisibility = 101;
      this.revealed = false;
      if (this.client) this.ghostize(false);
      this.forceMove(null);
    }, 20);
    void gibbed;
  }
}

/** The ectoplasm: reforms into the revenant after a minute, unless it's scattered (used in hand or thrown) */
export class Ectoplasm extends Item {
  override type = "/obj/item/ectoplasm/revenant";
  essence = 75;
  oldCkey: string | null = null;
  revenant: Revenant | null = null;
  reforming = true;
  inert = false;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.tryReform(), 600);
  }
  tryReform() {
    if (this.destroyed) return;
    if (this.reforming) {
      this.reforming = false;
      this.reform();
    } else {
      this.inert = true;
      this.visibleMessage(`<span class='warning'>${e(this.name)} settles down and seems lifeless.</span>`);
    }
  }
  override attackSelf(user: Mob) {
    if (!this.reforming || this.inert) return super.attackSelf(user);
    user.visibleMessage(`<span class='notice'>${e(user.name)} scatters ${e(this.name)} in all directions.</span>`, `<span class='notice'>You scatter ${e(this.name)} across the area. The particles slowly fade away.</span>`);
    user.unequip(this, true);
    this.qdel();
  }
  throwImpact() {
    if (this.inert) return;
    this.visibleMessage(`<span class='notice'>${e(this.name)} breaks into particles upon impact, which fade away to nothingness.</span>`);
    this.qdel();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(this.inert ? "<span class='revennotice'>It seems inert.</span>" : this.reforming ? "<span class='revenwarning'>It is shifting and distorted. It would be wise to destroy this.</span>" : "<span class='revenwarning'>It looks like a revenant is forming in it!</span>");
    return out;
  }
  reform() {
    const t = this.getTurf();
    if (!t || this.inert) return;
    this.visibleMessage(`<span class='revenwarning'>${e(this.name)} suddenly rises into the air before fading away.</span>`);
    const rev = this.revenant && !this.revenant.destroyed ? this.revenant : world.spawn<Revenant>("/mob/living/simple_animal/revenant", null);
    rev.stasis = false;
    rev.essence = rev.essenceRegenCap = this.essence;
    rev.invisibility = INVISIBILITY_REVENANT;
    rev.revealed = false;
    rev.forceMove(t);
    const player = [...world.players].find((p) => p.ckey === this.oldCkey && p.mob instanceof Observer);
    player?.setMob(rev);
    rev.toChat("<span class='revenbignotice'>You have reformed!</span>");
    this.qdel();
  }
}

// ---- the abilities ----
interface Ability {
  id: string;
  name: string;
  icon: string;
  unlock: number;
  cast: number;
  cooldown: number;
  range: number;
  reveal: number;
  stun: number;
  cast_(r: Revenant, turfs: import("../../engine/turf").Turf[]): void;
}
function revAction(id: string, name: string, state: string, use: (m: Mob) => void): MobAction {
  return { id, name, icon: "icons/mob/actions/actions_revenant.dmi", state, bg: "bg_revenant", use };
}
function spooky(t: Atom | null) {
  const fx = world.spawn<Atom>("/obj/effect/temp_visual/revenant", t?.getTurf() ?? null);
  fx.addTimer?.(() => fx.qdel(), 15);
}
const ABILITIES: Ability[] = [
  {
    id: "overload", name: "Overload Lights", icon: "overload_lights", unlock: 25, cast: 40, cooldown: 200, range: 5, reveal: 80, stun: 30,
    // Lights flare and spark, then arc lightning into everyone nearby
    cast_: (r, turfs) => {
      for (const t of turfs) for (const l of t.contents) {
        if (!(l instanceof Light) || !l.on) continue;
        l.visibleMessage(`<span class='warning'><b>${e(l.name)} suddenly flares brightly and begins to spark!</b></span>`);
        doSparks(4, l);
        spooky(l);
        l.addTimer(() => {
          if (!l.on) return;
          for (const m of world.mobsInView(l, 2)) {
            if (!(m instanceof Human) || m === (r as Mob)) continue;
            m.adjustFireLoss(15);
            m.paralyze(40);
            m.visibleMessage(`<span class='danger'>${e(m.name)} is struck by a bolt from ${e(l.name)}!</span>`, `<span class='userdanger'>You're struck by a bolt of purple lightning!</span>`);
            doSparks(4, m);
            m.playSound("sound/machines/defib_zap.ogg", 50, true);
          }
        }, 20);
      }
    },
  },
  {
    id: "defile", name: "Defile", icon: "defile", unlock: 10, cast: 30, cooldown: 150, range: 4, reveal: 40, stun: 20,
    // Corrupts nearby stuff: unblesses floors, rusts walls, opens lockers, cracks windows, flickers lights
    cast_: (_r, turfs) => {
      for (const t of turfs) {
        const tt = t as typeof t & { blessed?: boolean };
        if (tt.blessed) {
          tt.blessed = false;
          spooky(t);
        }
        if (t.type === "/turf/closed/wall" && prob(15)) {
          spooky(t);
          t.changeTurf("/turf/closed/wall/rust");
          continue;
        }
        if (t.type === "/turf/closed/wall/r_wall" && prob(10)) {
          spooky(t);
          t.changeTurf("/turf/closed/wall/r_wall/rust");
          continue;
        }
        if (t.isType("/turf/open/floor") && !t.isType("/turf/open/floor/plating") && prob(15)) (t as typeof t & { makePlating?(): void }).makePlating?.();
        for (const c of [...t.contents]) {
          if (c.isType("/obj/effect/decal/cleanable/food/salt")) {
            spooky(t);
            c.qdel();
          } else if (c.isType("/obj/structure/closet")) (c as Atom & { open?(): void }).open?.();
          else if (c.isType("/obj/structure/window")) {
            (c as Atom & { takeDamage?(n: number): void }).takeDamage?.(rand(30, 80));
            spooky(t);
          } else if (c instanceof Light) c.flicker(20);
        }
      }
    },
  },
  {
    id: "malfunction", name: "Malfunction", icon: "malfunction", unlock: 125, cast: 60, cooldown: 200, range: 4, reveal: 80, stun: 20,
    // Bots get emagged, people get a heavy EMP through their implants and gear, machines go haywire
    cast_: (r, turfs) => {
      for (const t of turfs) for (const c of [...t.contents]) {
        if (c === (r as Atom)) continue;
        if (c.isType("/mob/living/simple_animal/bot")) {
          spooky(c);
          c.emagAct(null);
        } else if (c instanceof Human) {
          c.toChat(`<span class='revenwarning'>You feel ${pick(["your sense of direction flicker out", "a stabbing pain in your head", "your mind fill with static"])}.</span>`);
          spooky(c);
          c.empAct(1);
        } else if (c.isType("/mob/living/silicon/robot")) {
          c.playSound("sound/machines/warning-buzzer.ogg", 50, true);
          spooky(c);
          doSparks(3, c);
          c.empAct(1);
        } else if (!c.isType("/mob") && !c.isType("/obj/machinery/power/apc") && !c.isType("/obj/machinery/power/smes")) {
          if (prob(20)) {
            if (prob(50)) spooky(c);
            c.emagAct(null);
          } else if (!c.isType("/obj/machinery/clonepod")) c.empAct(1);
        }
      }
    },
  },
  {
    id: "blight", name: "Blight", icon: "blight", unlock: 75, cast: 50, cooldown: 200, range: 3, reveal: 80, stun: 20,
    // Living things waste away: people catch the blight, animals sicken, plants wither
    cast_: (r, turfs) => {
      for (const t of turfs) for (const c of [...t.contents]) {
        if (c instanceof Human && c !== (r as Mob)) {
          if (!diseasesOf(c).some((i) => i.def.id === "revblight")) infect(c, "revblight");
          spooky(c);
        } else if (c instanceof SimpleAnimal && !(c instanceof Revenant) && c.stat !== Stat.Dead) {
          c.adjustToxLoss(rand(10, 25));
          spooky(c);
        } else if (c.isType("/obj/structure/spacevine") || c.isType("/obj/structure/glowshroom")) {
          spooky(c);
          c.qdel();
        }
      }
    },
  },
];

registerUI("revenant", (p, action, params) => {
  const r = p.mob;
  if (!(r instanceof Revenant) || action !== "transmit") return;
  const text = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 256);
  const listeners = world.mobsInView(r, 7).filter((m) => m instanceof Living && m !== r && m.stat !== Stat.Dead);
  if (!text || !listeners.length) return;
  const m = pick(listeners);
  r.toChat(`<span class='revennotice'><b>You transmit to ${e(m.name)}:</b> ${e(text)}</span>`);
  m.toChat(`<span class='revennotice'><b>You hear something behind you talking...</b> ${e(text)}</span>`);
  log(LogCategory.Say, `${r.ckey}/${r.name} (revenant transmit to ${m.ckey ?? "npc"}): ${text}`);
});

// Revenants can't touch the world; clicking a helpless human harvests them
world.events.on("preClick", (m: Mob, target: Atom, pre: { handled: boolean }) => {
  if (!(m instanceof Revenant)) return;
  pre.handled = true;
  if (target instanceof Human && Math.max(Math.abs(target.x - m.x), Math.abs(target.y - m.y)) <= 1) void m.harvest(target);
});

// revenant_blight.dm: Unnatural Wasting
registerDisease({
  id: "revblight",
  name: "Unnatural Wasting",
  agent: "Unholy Forces",
  desc: "",
  severity: "Harmful",
  cureText: "Holy water or extensive rest.",
  cures: ["/datum/reagent/water/holywater"],
  maxStages: 5,
  stageProb: 10,
  spread: "special" as never,
  selfCure: 0,
  symptoms: [1, 2, 3, 4, 5].map((stage) => [
    { chance: stage * 3, msg: `<span class='revennotice'>You suddenly feel ${pick(["sick and tired", "disoriented", "tired and confused", "nauseated", "faint", "dizzy"])}...</span>`, effect: (m: Living) => { m.confused += 8; m.adjustStaminaLoss(20); m.adjustToxLoss(stage); } },
    { chance: 45, effect: (m: Living) => void m.adjustStaminaLoss(stage) },
    ...(stage >= 2 ? [{ chance: stage * 3, emote: stage >= 3 ? pick(["pale", "shiver"]) : "pale" }] : []),
  ]),
} as never);

// events/revenant_spawn_event.dm: needs at least 20 dead to feed on
registerEvent({
  id: "revenant",
  name: "Spawn Revenant",
  path: "/datum/round_event_control/revenant",
  fallbackWeight: 7,
  maxOccurrences: 1,
  minPlayers: 5,
  run: async () => {
    const dead = [...world.mobs].filter((m) => m.stat === Stat.Dead || m instanceof Observer);
    if (dead.length < 20) return void log(LogCategory.Game, `A revenant tried to spawn, but there were only ${dead.length}/20 dead mobs.`);
    const candidates = await pollGhosts("Do you want to play as a revenant?", 30);
    if (!candidates.length) return;
    const chosen = pick(candidates);
    let spots = [...world.mobs].filter((m) => m.stat === Stat.Dead && m.z === world.stationZ && m.getTurf()).map((m) => m.getTurf()!);
    if (spots.length < 15) spots = spots.concat([...world.atoms.values()].filter((a) => a.isType("/obj/structure/bodycontainer") && a.z === world.stationZ).map((a) => a.getTurf()!).filter(Boolean));
    if (!spots.length) spots = [...world.atoms.values()].filter((a) => a.isType("/obj/effect/landmark/carpspawn")).map((a) => a.getTurf()!).filter(Boolean);
    const at = spots.length ? pick(spots) : chosen.mob?.getTurf();
    if (!at) return;
    const rev = world.spawn<Revenant>("/mob/living/simple_animal/revenant", at);
    chosen.setMob(rev);
    rev.toChat("<span class='deadsay'><span class='big bold'>You are a revenant.</span></span>");
    rev.toChat("<b>Your formerly mundane spirit has been infused with alien energies and empowered into a revenant.</b>");
    rev.toChat("<b>You are not dead, not alive, but somewhere in between. You are capable of limited interaction with both worlds.</b>");
    rev.toChat("<b>You are invincible and invisible to everyone but other ghosts. Most abilities will reveal you, rendering you vulnerable.</b>");
    rev.toChat("<b>To function, you are to drain the life essence from humans. This essence is a resource, as well as your health, and will power all of your abilities.</b>");
    rev.toChat("<b><i>You do not remember anything of your past lives, nor will you remember anything about this one after your death.</i></b>");
    log(LogCategory.Game, `${chosen.ckey} became a revenant`);
  },
});

registerType("/mob/living/simple_animal/revenant", Revenant);
registerType("/obj/item/ectoplasm/revenant", Ectoplasm);

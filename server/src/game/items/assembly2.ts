// the rest of the assembly family: voice analyzers, health sensors, infrared emitters and mousetraps.
// Ported from modules/assembly/{voice,health,infrared,mousetrap}.dm. now you can make a bomb that goes off
// when someone says "hello", which is a normal thing to want
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import type { Movable, ThrownThing } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Assembly, AssemblyHolder } from "./assembly";
import { Effect } from "../effects/effects";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Trait } from "../../engine/traits";
import { Stat } from "../../engine/mob";
import { prob, pick } from "../util";

// ---- voice analyzer ----
const VOICE_MODES = ["inclusive", "exclusive", "recognizer", "voice sensor"];
const analyzers = new Set<VoiceAnalyzer>();
export class VoiceAnalyzer extends Assembly {
  override type = "/obj/item/assembly/voice";
  listening = false;
  recorded = "";
  /** 1 inclusive, 2 exclusive, 3 recognizer, 4 voice sensor */
  voiceMode = 1;
  override initialize() {
    super.initialize();
    analyzers.add(this);
  }
  override qdel() {
    analyzers.delete(this);
    super.qdel();
  }
  hear(speaker: Atom, text: string) {
    if (speaker === this || !text) return;
    if (this.listening) return this.recordSpeech(speaker, text);
    if (this.check(speaker, text)) this.addTimer(() => this.pulse(), 1000);
  }
  recordSpeech(speaker: Atom, text: string) {
    switch (this.voiceMode) {
      case 1:
      case 2:
        this.recorded = text;
        this.listening = false;
        this.say(`Activation message is '${text}'.`);
        break;
      case 3:
        this.recorded = speaker.name;
        this.listening = false;
        this.say("Your voice pattern is saved.");
        break;
      case 4:
        this.addTimer(() => this.pulse(), 1000);
    }
  }
  check(speaker: Atom, text: string) {
    switch (this.voiceMode) {
      case 1: return !!this.recorded && text.toLowerCase().includes(this.recorded.toLowerCase());
      case 2: return !!this.recorded && text === this.recorded;
      case 3: return !!this.recorded && speaker.name === this.recorded;
      case 4: return true;
    }
    return false;
  }
  override activate() {
    if (!this.secured || this.pair) return false;
    this.listening = !this.listening;
    this.say(`${this.listening ? "Now" : "No longer"} recording input.`);
    return true;
  }
  override attackSelf(_user: Mob) {
    this.activate();
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("multitool")) {
      this.voiceMode = (this.voiceMode % VOICE_MODES.length) + 1;
      user.toChat(`<span class='notice'>You set ${escapeHtml(this.name)} into ${VOICE_MODES[this.voiceMode - 1]} mode.</span>`);
      this.listening = false;
      this.recorded = "";
      return true;
    }
    return super.attackBy(item, user);
  }
  override toggleSecure() {
    this.listening = false;
    return super.toggleSecure();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Use a multitool to swap between \"inclusive\", \"exclusive\", \"recognizer\", and \"voice sensor\" mode.</span>");
    return l;
  }
}
world.events.on("hear", (speaker: Atom, text: string, _lang: string, mode: string) => {
  const s = speaker.getTurf();
  if (!s) return;
  for (const v of analyzers) {
    if (v.destroyed) continue;
    const t = v.getTurf();
    if (!t || t.z !== s.z || Math.max(Math.abs(t.x - s.x), Math.abs(t.y - s.y)) > (mode === "whisper" ? 1 : 7) || !world.lineOfSight(s, t)) continue;
    v.hear(speaker, text);
  }
});

// ---- health sensor ----
const HEALTH_THRESHOLD_CRIT = 0;
const HEALTH_THRESHOLD_DEAD = -100;
export class HealthSensor extends Assembly {
  override type = "/obj/item/assembly/health";
  scanning = false;
  healthScan: number | null = null;
  alarmHealth = HEALTH_THRESHOLD_CRIT;
  override activate() {
    if (!super.activate()) return false;
    this.toggleScan();
    return true;
  }
  toggleScan() {
    if (!this.secured) return;
    this.scanning = !this.scanning;
    if (this.scanning) SSobj.processing.add(this);
  }
  override toggleSecure() {
    const s = super.toggleSecure();
    if (!s) this.scanning = false;
    else if (this.scanning) SSobj.processing.add(this);
    return s;
  }
  override altClick(user: Mob) {
    this.alarmHealth = this.alarmHealth === HEALTH_THRESHOLD_CRIT ? HEALTH_THRESHOLD_DEAD : HEALTH_THRESHOLD_CRIT;
    user.toChat(`<span class='notice'>You toggle ${escapeHtml(this.name)} to "detect ${this.alarmHealth === HEALTH_THRESHOLD_DEAD ? "death" : "critical state"}" mode.</span>`);
    return true;
  }
  process() {
    if (!this.scanning || !this.secured) return PROCESS_KILL;
    // Like getTurf but for mobs: whoever's wearing the bomb
    let a: Atom | null = this;
    while (a && !(a instanceof Living)) a = a.loc;
    if (!(a instanceof Living)) return;
    this.healthScan = a.health;
    if (a.health <= this.alarmHealth) {
      this.pulse();
      this.beep(1);
      this.toggleScan();
      return PROCESS_KILL;
    }
  }
  override attackSelf(user: Mob) {
    user.toChat(`<span class='notice'>You toggle ${escapeHtml(this.name)} ${this.scanning ? "off" : "on"}.</span>`);
    this.toggleScan();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("Use it in hand to turn it off/on and Alt-click to swap between \"detect death\" mode and \"detect critical state\" mode.");
    l.push(`${this.scanning ? `The sensor is on and you can see ${this.healthScan ?? "nothing"} displayed on the screen` : "The sensor is off"}.`);
    return l;
  }
}

// ---- infrared emitter ----
export class IBeam extends Effect {
  override type = "/obj/effect/beam/i_beam";
  master: InfraredEmitter | null = null;
  override crossed(thing: Movable) {
    if (thing instanceof IBeam || !this.master) return;
    this.master.triggerBeam(thing);
  }
}
export class InfraredEmitter extends Assembly {
  override type = "/obj/item/assembly/infra";
  on = false;
  visible = false;
  maxlength = 8;
  beams: IBeam[] = [];
  private builtAt = "";
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override qdel() {
    this.clearBeams();
    super.qdel();
  }
  override activate() {
    if (!super.activate()) return false;
    this.on = !this.on;
    this.refreshBeam();
    this.updateIcon();
    return true;
  }
  override toggleSecure() {
    const s = super.toggleSecure();
    this.refreshBeam();
    return s;
  }
  clearBeams() {
    for (const b of this.beams) b.qdel();
    this.beams = [];
    this.builtAt = "";
  }
  /** Where the beam starts: our turf, but only if we (or our holder) are lying on the floor */
  origin(): Turf | null {
    const host: Atom = this.pair ?? this;
    return host.loc?.isTurf() ? host.getTurf() : null;
  }
  refreshBeam() {
    this.clearBeams();
    const t = this.origin();
    if (!this.on || !this.secured || !t) return;
    const dir = (this.pair ?? this).dir || 2;
    let cur: Turf | null = t.getStep(dir);
    for (let i = 0; i < this.maxlength && cur; i++) {
      // beams sail over tables and through glass, but walls and dense stuff stop them
      if (cur.density || cur.contents.some((c) => c.density && !c.isType("/obj/structure/table") && !c.isType("/obj/structure/window") && !c.isType("/obj/structure/grille"))) break;
      const b = world.spawn<IBeam>("/obj/effect/beam/i_beam", cur);
      b.master = this;
      b.dir = dir;
      b.invisibility = this.visible ? 0 : 101;
      if (this.pair instanceof AssemblyHolder) b.iconState = `ibeam_${this.pair.left === this ? "l" : "r"}`;
      this.beams.push(b);
      cur = cur.getStep(dir);
    }
    this.builtAt = `${t.x},${t.y},${t.z},${dir}`;
  }
  process() {
    // Moved, turned, or something new in the way: redraw
    const t = this.origin();
    const key = t && this.on && this.secured ? `${t.x},${t.y},${t.z},${(this.pair ?? this).dir || 2}` : "";
    if (key !== this.builtAt || (key && this.beams.some((b) => b.destroyed || b.getTurf()?.contents.some((c) => c.density && c instanceof Living)))) this.refreshBeam();
  }
  triggerBeam(_thing: Movable) {
    if (!this.secured || !this.on || this.nextActivate > world.time) return;
    this.pulse(false);
    this.beep(3);
    this.nextActivate = world.time + 3000;
  }
  override altClick(user: Mob) {
    const host = this.pair ?? this;
    host.dir = ({ 1: 4, 4: 2, 2: 8, 8: 1 } as Record<number, number>)[host.dir] ?? 2;
    user.toChat(`<span class='notice'>You rotate ${escapeHtml(this.name)}.</span>`);
    this.refreshBeam();
    return true;
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.on) o.push({ icon: this.icon, state: "infrared_on" });
    if (this.on && this.visible && this.secured) o.push({ icon: this.icon, state: "infrared_visible" });
    return o;
  }
  override uiData() {
    return { kind: "infra", on: this.on, visible: this.visible };
  }
  override uiAct(_user: Mob, action: string) {
    if (action === "power") this.on = !this.on;
    else if (action === "visible") this.visible = !this.visible;
    else return false;
    this.updateIcon();
    this.refreshBeam();
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The infrared trigger is ${this.on ? "on" : "off"}.</span>`);
    return l;
  }
}

// ---- mousetrap ----
export class Mousetrap extends Assembly {
  override type = "/obj/item/assembly/mousetrap";
  armed = false;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.armed ? "mousetraparmed" : "mousetrap";
  }
  override activate() {
    if (!super.activate()) return false;
    this.armed = !this.armed;
    const holder = this.loc;
    if (!this.armed && holder instanceof Human && (holder.hasTrait(Trait.Dumb) || holder.hasTrait(Trait.Clumsy)) && prob(50)) {
      holder.toChat("<span class='warning'>Your hand slips, setting off the trigger!</span>");
      this.pulse();
    }
    this.updateIcon();
    this.playSound("sound/weapons/handcuffs.ogg", 30, true, -3);
    return true;
  }
  /** snap. type is "feet" or a hand zone */
  triggered(target: Atom | null, kind: "feet" | "l_hand" | "r_hand" = "feet") {
    if (!this.armed) return;
    if (target instanceof Human) {
      if (!target.hasTrait(Trait.PiercImmune)) {
        if (kind === "feet" && !target.slots.shoes) {
          target.applyDamage(1, "brute", pick(["l_leg", "r_leg"]));
          target.paralyze(6000);
        } else if (kind !== "feet" && !target.slots.gloves) {
          target.applyDamage(1, "brute", kind === "l_hand" ? "l_arm" : "r_arm");
          target.stun(6000);
        }
      }
    } else if (target?.isType("/mob/living/simple_animal/mouse") && target instanceof Living) {
      this.visibleMessage("<span class='boldannounce'>SPLAT!</span>");
      if (target.stat !== Stat.Dead) target.death();
    } else if (target?.isType("/mob/living/simple_animal/hostile/rat") && target instanceof Living) {
      this.visibleMessage("<span class='boldannounce'>Clink!</span>");
      target.applyDamage(5);
      target.stun(1000);
    }
    this.playSound("sound/effects/snap.ogg", 50, true);
    this.armed = false;
    this.updateIcon();
    this.pair?.updateIcon();
    this.pulse();
  }
  clumsySnap(user: Mob) {
    if (!(user instanceof Human) || !(user.hasTrait(Trait.Clumsy) || user.hasTrait(Trait.Dumb)) || !prob(50)) return false;
    this.triggered(user, user.activeHand % 2 ? "r_hand" : "l_hand");
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} accidentally sets off ${escapeHtml(this.name)}, breaking their fingers.</span>`, `<span class='warning'>You accidentally trigger ${escapeHtml(this.name)}!</span>`);
    return true;
  }
  override attackSelf(user: Mob) {
    if (this.armed && this.clumsySnap(user)) return;
    user.toChat(`<span class='notice'>You ${this.armed ? "disarm" : "arm"} ${escapeHtml(this.name)}.</span>`);
    this.armed = !this.armed;
    this.updateIcon();
    this.playSound("sound/weapons/handcuffs.ogg", 30, true, -3);
  }
  override attackHand(user: Mob) {
    if (this.armed && this.clumsySnap(user)) return true;
    return super.attackHand(user);
  }
  /** hitby(): something thrown at an armed trap sets it off */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (!this.armed) return super.hitby(AM, skipcatch, hitpush, blocked, TT);
    this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} is triggered by ${escapeHtml(AM.name)}.</span>`);
    this.triggered(null);
    return false;
  }
  override crossed(thing: Movable) {
    if (!this.armed) return;
    if (thing instanceof Human) {
      if (thing.moveIntent !== "run" || thing.lying) return;
      this.triggered(thing);
      thing.visibleMessage(`<span class='warning'>${escapeHtml(thing.name)} accidentally steps on ${escapeHtml(this.name)}.</span>`, `<span class='warning'>You accidentally step on ${escapeHtml(this.name)}</span>`, undefined, thing);
    } else if (thing.isType("/mob/living/simple_animal/mouse")) this.triggered(thing);
    else if (!(thing instanceof Living) && thing.density) this.triggered(thing);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The pressure plate is ${this.armed ? "primed" : "safe"}.</span>`);
    return l;
  }
}

registerType("/obj/item/assembly/voice", VoiceAnalyzer);
registerType("/obj/item/assembly/health", HealthSensor);
registerType("/obj/item/assembly/infra", InfraredEmitter);
registerType("/obj/effect/beam/i_beam", IBeam);
registerType("/obj/item/assembly/mousetrap", Mousetrap);

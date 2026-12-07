// nanites. The original datum/component/nanites + every nanite program in modules/research/nanites/nanite_programs.
// a host has a nanite volume that regenerates and gets spent by programs; programs have activation/deactivation/
// kill/trigger codes that remotes and sensors send around; cloud backups keep everyone's programs in sync.
// Machines that put them in you live in nanite_machines.ts. What could possibly go wrong
import { stationName } from "../station_name";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Subsystem, Master } from "../../controllers/master";
import { subtypesOf, typeExists, resolvedVars } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { Human, Carbon } from "../mobs/human";
import { Trait } from "../../engine/traits";
import { healthScan } from "../medical/medical";
import { getOrgan } from "../medical/organs";
import { Heart } from "../medical/internal_organs/heart";
import { explosion } from "../explosion";
import { REAGENTS } from "../reagents/holder";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { Revolutionary } from "../antag/revolution";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";

export const NANITE_SYNC_DELAY = 300;
export const NANITE_PROGRAM_LIMIT = 20;
export enum TimerType { Deactivate = 1, SelfDelete, Trigger, Reset }
export const TIMER_NAMES: Record<number, string> = { 1: "Deactivate", 2: "Self-Delete", 3: "Trigger", 4: "Reset Activation Timer" };

// ---- extra settings (the original set_extra_setting / get_extra_setting pairs, as data) ----
export interface Setting {
  kind: "number" | "text" | "choice";
  min?: number;
  max?: number;
  choices?: string[];
  def: number | string;
}
const code = (min = 1): Setting => ({ kind: "number", min, max: 9999, def: 0 });
const dir: Setting = { kind: "choice", choices: ["Above", "Below"], def: "Above" };

// ---- what each program does ----
interface Behaviour {
  check?(p: NaniteProgram): boolean;
  active?(p: NaniteProgram): void;
  enable?(p: NaniteProgram): void;
  disable?(p: NaniteProgram): void;
  trigger?(p: NaniteProgram, message?: string): void;
  death?(p: NaniteProgram): void;
  hear?(p: NaniteProgram, text: string): void;
  settings?: Record<string, Setting>;
  /** emp/shock immune (original program_flags) */
  empImmune?: boolean;
  shockImmune?: boolean;
}
const chems = (m: Living) => (m instanceof Carbon ? [...m.reagents.list] : []);
const hasAnyDamage = (m: Living) => m.getBruteLoss() > 0 || m.getFireLoss() > 0;
const heal = (m: Living, n: number) => (m.adjustBruteLoss(-n), m.adjustFireLoss(-n));
/** Original sensor "spent" logic: fires once on the rising edge */
function edge(p: NaniteProgram, detected: boolean) {
  if (!detected) return (p.state.spent = false), false;
  if (p.state.spent) return false;
  p.state.spent = true;
  return true;
}
function above(p: NaniteProgram, value: number, threshold: number) {
  return p.extra.Direction === "Below" ? value < threshold : value >= threshold;
}

const B: Record<string, Behaviour> = {
  // ---- healing ----
  regenerative: { check: (p) => hasAnyDamage(p.host!), active: (p) => heal(p.host!, 1) },
  temperature: {
    check: (p) => Math.abs(p.host!.bodytemperature - 310.055) >= 30,
    active: (p) => {
      const h = p.host!;
      if (h.bodytemperature > 310.055) h.bodytemperature = Math.max(310.055, h.bodytemperature - 60);
      else h.bodytemperature = Math.min(310.055, h.bodytemperature + 60);
    },
  },
  purging: {
    check: (p) => p.host!.toxLoss > 0 || chems(p.host!).length > 0,
    active: (p) => {
      p.host!.adjustToxLoss(-1);
      for (const r of chems(p.host!)) (p.host as Carbon).reagents.remove(r.type, 1);
    },
  },
  purging_advanced: {
    check: (p) => p.host!.toxLoss > 0 || chems(p.host!).some((r) => r.type.startsWith("/datum/reagent/toxin")),
    active: (p) => {
      p.host!.adjustToxLoss(-1);
      for (const r of chems(p.host!)) if (r.type.startsWith("/datum/reagent/toxin")) (p.host as Carbon).reagents.remove(r.type, 1);
    },
  },
  brain_heal: { check: (p) => p.host!.brainLoss > 0, active: (p) => p.host!.adjustBrainLoss(-1) },
  brain_heal_advanced: { check: (p) => p.host!.brainLoss > 0, active: (p) => p.host!.adjustBrainLoss(-2) },
  blood_restoring: {
    check: (p) => p.host instanceof Human && p.host.bloodVolume < 475,
    active: (p) => void ((p.host as Human).bloodVolume += 2),
  },
  // Mechanical repair: works on hosts with robotic bits (our limbs module tags them)
  repairing: {
    check: (p) => hasAnyDamage(p.host!) && !!(p.host as Living & { hasRoboticLimb?(): boolean }).hasRoboticLimb?.(),
    active: (p) => heal(p.host!, 1),
  },
  regenerative_advanced: { active: (p) => heal(p.host!, 3) },
  "triggered/defib": {
    trigger: (p) => {
      const h = p.host!;
      h.toChat("<span class='notice'>You feel a faint buzzing in your chest...</span>");
      h.addTimer(() => {
        h.playSound("sound/machines/defib_charge.ogg", 50, false);
        h.addTimer(() => {
          h.playSound("sound/machines/defib_zap.ogg", 50, false);
          const ok = h instanceof Carbon && h.stat === Stat.Dead && Date.now() - h.timeOfDeath < 180_000 && h.getBruteLoss() < 180 && h.getFireLoss() < 180 && (!(h instanceof Human) || !!getOrgan(h, "heart"));
          if (!ok) return h.playSound("sound/machines/defib_failed.ogg", 50, false);
          h.playSound("sound/machines/defib_success.ogg", 50, false);
          const heart = h instanceof Human ? getOrgan(h, "heart") : null;
          if (heart instanceof Heart) heart.restart();
          h.revive();
          h.emote?.("gasp");
          h.jitteriness += 100;
          log(LogCategory.Game, `${h.name} was defibrillated by nanites`);
        }, 30);
      }, 50);
    },
  },
  // ---- buffing ----
  nervous: { enable: (p) => void (p.host!.stunMod *= 0.5), disable: (p) => void (p.host!.stunMod *= 2) },
  "triggered/adrenaline": {
    trigger: (p) => {
      const h = p.host!;
      h.toChat("<span class='notice'>You feel a sudden surge of energy!</span>");
      h.stunnedUntil = h.knockdownUntil = h.paralyzedUntil = h.unconsciousUntil = 0;
      h.adjustStaminaLoss(-75);
      if (h.resting) h.setResting(false, true);
      h.updateMobility();
      if (h instanceof Carbon && typeExists("/datum/reagent/medicine/stimulants")) h.reagents.add("/datum/reagent/medicine/stimulants", 1.5);
    },
  },
  hardening: { enable: (p) => armor(p.host!, { melee: 50, bullet: 35 }), disable: (p) => armor(p.host!, { melee: -50, bullet: -35 }) },
  refractive: { enable: (p) => armor(p.host!, { laser: 50, energy: 35 }), disable: (p) => armor(p.host!, { laser: -50, energy: -35 }) },
  coagulating: {}, // No bleeding wounds in 2019 to slow down. Pure placebo, very efficient placebo
  conductive: { shockImmune: true, enable: (p) => void p.host!.traits.add(Trait.ShockImmune), disable: (p) => void p.host!.traits.delete(Trait.ShockImmune) },
  mindshield: {
    enable: (p) => {
      if (p.host?.mind?.hasAntagDatum(Revolutionary)) return;
      p.host!.traits.add(Trait.Mindshield);
    },
    disable: (p) => void p.host!.traits.delete(Trait.Mindshield),
  },
  // ---- utility ----
  viral: {
    settings: { "Program Overwrite": { kind: "choice", choices: ["Add To", "Overwrite", "Ignore"], def: "Add To" }, "Cloud Overwrite": { kind: "choice", choices: ["Keep", "Disable", "Set"], def: "Keep" }, "Cloud ID": { kind: "number", min: 1, max: 100, def: 1 } },
    active: (p) => {
      for (const m of world.mobsInView(p.host!, 5)) {
        if (m === p.host || !(m instanceof Living) || !prob(5)) continue;
        const other = naniteOf(m);
        if (!other) continue;
        if (p.extra["Program Overwrite"] !== "Ignore") other.sync(p.nanites, p.extra["Program Overwrite"] === "Overwrite");
        if (p.extra["Cloud Overwrite"] === "Disable") other.cloudId = 0;
        else if (p.extra["Cloud Overwrite"] === "Set") other.cloudId = Number(p.extra["Cloud ID"]) || 0;
      }
    },
  },
  monitoring: { enable: (p) => void monitored.add(p.host!), disable: (p) => void monitored.delete(p.host!) },
  "triggered/self_scan": {
    settings: { "Scan Type": { kind: "choice", choices: ["Medical", "Chemical", "Nanite"], def: "Medical" } },
    trigger: (p) => {
      const h = p.host!;
      if (h.stat === Stat.Dead) return;
      const t = p.extra["Scan Type"];
      if (t === "Nanite") return p.nanites.scan(h, true);
      if (t === "Chemical") {
        if (!chems(h).length) return h.toChat("<span class='notice'>Subject contains no reagents.</span>");
        h.toChat("<span class='notice'>Subject contains the following reagents:</span>");
        for (const r of chems(h)) h.toChat(`<span class='notice'>${r.volume.toFixed(1)} units of ${escapeHtml(REAGENTS.get(r.type)?.name ?? r.type)}</span>`);
        return;
      }
      healthScan(h, h);
    },
  },
  stealth: { enable: (p) => void (p.nanites.stealth = true), disable: (p) => void (p.nanites.stealth = false) },
  relay: { settings: { "Relay Channel": { kind: "number", min: 1, max: 9999, def: 1 } }, enable: (p) => void relays.add(p), disable: (p) => void relays.delete(p) },
  metabolic_synthesis: {
    check: (p) => p.host instanceof Human && p.host.nutrition > 450,
    active: (p) => void ((p.host as Human).nutrition -= 0.5),
  },
  "triggered/access": {
    trigger: (p) => {
      const h = p.host!;
      const acc = new Set<number>();
      for (const i of [...h.held, h instanceof Human ? h.slots.wear_id : null]) for (const a of (i as (Atom & { getId?(): { access: number[] } | null }) | null)?.getId?.()?.access ?? []) acc.add(a);
      p.state.access = [...acc];
    },
  },
  spreading: {
    active: (p) => {
      if (!prob(10)) return;
      const targets = world.mobsInView(p.host!, 5).filter((m): m is Living => m instanceof Living && m !== p.host && m instanceof Carbon);
      if (!targets.length) return;
      const t = pick(targets);
      const protection = t instanceof Human ? Math.min(1, ((t.slots.wear_suit?.permeabilityCoefficient ?? 1) < 0.5 ? 0.5 : 0) + ((t.slots.head?.permeabilityCoefficient ?? 1) < 0.5 ? 0.3 : 0)) : 0;
      if (!prob(100 - protection * 100)) return;
      const n = addNanites(t, 10);
      n.sync(p.nanites);
      investigateLog(t, `was infected by spreading nanites by ${keyName(p.host)} at ${areaCoord(t)}.`, InvestigateSubject.Nanites);
    },
  },
  mitosis: {
    active: (p) => {
      if (p.nanites.cloudId) return;
      const rep = Math.round(p.nanites.volume / 50) * 0.5;
      p.nanites.adjust(rep);
      if (prob(rep)) {
        const fault = pick(p.nanites.programs);
        if (fault !== p) fault.softwareError();
      }
    },
  },
  // ---- weapons ----
  flesh_eating: {
    active: (p) => {
      p.host!.adjustBruteLoss(1);
      if (prob(3)) p.host!.toChat("<span class='warning'>You feel a stab of pain from somewhere inside you.</span>");
    },
  },
  poison: {
    active: (p) => {
      p.host!.adjustToxLoss(1);
      if (prob(2)) {
        p.host!.toChat("<span class='warning'>You feel nauseous.</span>");
        (p.host as Carbon & { vomit?(n: number): void }).vomit?.(20);
      }
    },
  },
  memory_leak: {
    active: (p) => {
      if (!prob(6)) return;
      const t = pick(p.nanites.programs);
      if (t !== p) t.softwareError();
    },
  },
  aggressive_replication: {
    active: (p) => {
      const extra = Math.round((p.nanites.volume / 200) * 10) / 10;
      p.nanites.adjust(extra);
      p.host!.adjustBruteLoss(extra / 2);
    },
  },
  meltdown: {
    active: (p) => p.host!.adjustFireLoss(3.5),
    enable: (p) => {
      p.host!.toChat("<span class='userdanger'>Your blood is burning!</span>");
      p.nanites.safety = 0;
    },
    disable: (p) => p.host!.toChat("<span class='warning'>Your blood cools down, and the pain gradually fades.</span>"),
  },
  "triggered/explosive": {
    trigger: (p) => {
      const h = p.host!;
      h.visibleMessage(`<span class='warning'>${escapeHtml(h.name)} starts emitting a high-pitched buzzing, and their skin begins to glow...</span>`, "<span class='userdanger'>You start emitting a high-pitched buzzing, and your skin begins to glow...</span>");
      const n = p.nanites;
      h.addTimer(() => {
        if (naniteOf(h) !== n) return;
        const v = n.volume;
        const t = h.getTurf();
        log(LogCategory.Attack, `${h.name} exploded from chain detonation nanites`);
        n.remove();
        if (t) explosion(t, Math.floor(v / 200) - 1, Math.floor(v / 100) - 1, Math.floor(v / 50) - 1);
      }, Math.max(25, Math.min(150, n.volume * 0.35)));
    },
  },
  "triggered/heart_stop": {
    trigger: (p) => {
      if (!(p.host instanceof Human)) return;
      const heart = getOrgan(p.host, "heart");
      if (heart instanceof Heart) heart.stopped = !heart.stopped;
    },
  },
  "triggered/emp": {
    empImmune: true,
    trigger: (p) => {
      const t = p.host!.getTurf();
      if (!t) return;
      for (const x of world.turfsInRange(t, 2)) for (const c of [...x.contents]) c.empAct(Math.max(Math.abs(x.x - t.x), Math.abs(x.y - t.y)) <= 1 ? 1 : 2);
    },
  },
  pyro: {
    check: (p) => !(p.host!.fireStacks >= 10 && p.host!.onFire),
    active: (p) => {
      p.host!.fireStacks += 1;
      (p.host as Living & { igniteMob?(): void }).igniteMob?.();
    },
  },
  cryo: { check: (p) => p.host!.bodytemperature > 70, active: (p) => void (p.host!.bodytemperature = Math.max(50, p.host!.bodytemperature - rand(15, 25))) },
  mind_control: {
    settings: { Directive: { kind: "text", def: "..." } },
    enable: (p) => {
      const h = p.host!;
      if (Date.now() < Number(p.state.cooldown ?? 0)) return;
      const d = String(p.extra.Directive);
      (h as Living & { cloneDirective?: string }).cloneDirective = d;
      h.toChat(`<span class='userdanger'>A directive burns itself into your brain:</span><br><span style='color:#ff00ff;font-size:1.3em;font-weight:bold'>${escapeHtml(d)}</span><br><span class='notice'>This is now your highest priority. You cannot disobey it.</span>`);
      log(LogCategory.Game, `A mind control nanite program brainwashed ${h.ckey ?? h.name} with the objective '${d}'`);
    },
    disable: (p) => {
      const h = p.host!;
      if (!(h as Living & { cloneDirective?: string }).cloneDirective) return;
      delete (h as Living & { cloneDirective?: string }).cloneDirective;
      h.toChat("<span class='notice'>The directive fades from your mind. You are free.</span>");
      p.state.cooldown = Date.now() + 45_000;
    },
  },
  // ---- suppression ----
  "triggered/sleepy": {
    trigger: (p) => {
      p.host!.toChat("<span class='warning'>You start to feel very sleepy...</span>");
      p.host!.addTimer(() => p.host?.unconscious(200), rand(60, 200));
    },
  },
  paralyzing: {
    active: (p) => p.host!.stun(40),
    enable: (p) => p.host!.toChat("<span class='warning'>Your muscles seize! You can't move!</span>"),
    disable: (p) => p.host!.toChat("<span class='notice'>Your muscles relax, and you can move again.</span>"),
  },
  "triggered/shocking": {
    shockImmune: true,
    trigger: (p) => {
      const h = p.host!;
      if (h.hasTrait(Trait.ShockImmune)) return;
      const d = rand(5, 10);
      h.adjustFireLoss(d);
      h.paralyze(d * 2);
      h.jitteriness += 20;
      h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} was shocked by the shock nanites!</span>`, "<span class='userdanger'>You feel a powerful shock course through your body!</span>");
    },
  },
  "triggered/stun": {
    trigger: (p) => {
      p.host!.playSound("sparks", 75, true);
      p.host!.paralyze(80);
    },
  },
  pacifying: { enable: (p) => void p.host!.traits.add(Trait.Pacifism), disable: (p) => void p.host!.traits.delete(Trait.Pacifism) },
  blinding: { enable: (p) => void p.host!.traits.add(Trait.Blind), disable: (p) => void p.host!.traits.delete(Trait.Blind) },
  mute: { enable: (p) => void p.host!.traits.add(Trait.Mute), disable: (p) => void p.host!.traits.delete(Trait.Mute) },
  fake_death: {
    enable: (p) => {
      p.host!.emote?.("deathgasp");
      p.host!.traits.add(Trait.DeathComa);
    },
    disable: (p) => void p.host!.traits.delete(Trait.DeathComa),
  },
  "triggered/comm/speech": {
    settings: { Sentence: { kind: "text", def: "" }, "Comm Code": code(0) },
    trigger: (p, msg) => {
      const s = msg || String(p.extra.Sentence);
      if (p.host!.stat === Stat.Dead || !s || s.startsWith("*")) return;
      p.host!.toChat("<span class='warning'>You feel compelled to speak...</span>");
      p.host!.say(s);
    },
  },
  "triggered/comm/voice": {
    settings: { Message: { kind: "text", def: "" }, "Comm Code": code(0) },
    trigger: (p, msg) => {
      if (p.host!.stat === Stat.Dead) return;
      p.host!.toChat(`<i>You hear a strange, robotic voice in your head...</i> "<span class='robot'>${escapeHtml(msg || String(p.extra.Message))}</span>"`);
    },
  },
  "triggered/comm/hallucination": {
    settings: { "Hallucination Type": { kind: "choice", choices: ["Random", "Message", "Sound", "Station Message", "Fire", "Shock"], def: "Random" }, Details: { kind: "text", def: "" }, "Comm Code": code(0) },
    trigger: (p, msg) => {
      const h = p.host!;
      let kind = String(p.extra["Hallucination Type"]);
      if (msg && kind !== "Message") return;
      if (kind === "Random") kind = pick(["Message", "Sound", "Station Message", "Fire", "Shock"]);
      const details = msg || String(p.extra.Details);
      hallucinate(h, kind, details);
    },
  },
  // ---- sensors ----
  sensor: { settings: { "Sent Code": code() } },
  "sensor/repeat": {
    settings: { "Sent Code": code(), Delay: { kind: "number", min: 0, max: 3600, def: 0 } },
    trigger: (p) => void p.host!.addTimer(() => p.sendCode(), Number(p.extra.Delay) * 10),
  },
  "sensor/relay_repeat": {
    settings: { "Sent Code": code(), "Relay Channel": code(), Delay: { kind: "number", min: 0, max: 3600, def: 0 } },
    trigger: (p) => void p.host!.addTimer(() => relaySignal(Number(p.extra["Sent Code"]), Number(p.extra["Relay Channel"]), `a ${p.name} program`), Number(p.extra.Delay) * 10),
  },
  "sensor/health": {
    settings: { "Sent Code": code(), "Health Percent": { kind: "number", min: -99, max: 100, def: 50 }, Direction: dir },
    active: (p) => edge(p, above(p, (p.host!.health / p.host!.maxHealth) * 100, Number(p.extra["Health Percent"]))) && p.sendCode(),
  },
  "sensor/crit": { settings: { "Sent Code": code() }, active: (p) => edge(p, p.host!.stat === Stat.SoftCrit || (p.host!.stat === Stat.Unconscious && p.host!.health <= 0)) && p.sendCode() },
  "sensor/death": { settings: { "Sent Code": code() }, death: (p) => p.sendCode() },
  "sensor/nanite_volume": {
    settings: { "Sent Code": code(), "Nanite Percent": { kind: "number", min: 1, max: 100, def: 50 }, Direction: dir },
    active: (p) => {
      const n = p.nanites;
      const pct = ((n.volume - n.safety) / Math.max(1, n.max - n.safety)) * 100;
      if (edge(p, above(p, pct, Number(p.extra["Nanite Percent"])))) p.sendCode();
    },
  },
  "sensor/damage": {
    settings: { "Sent Code": code(), "Damage Type": { kind: "choice", choices: ["Brute", "Burn", "Toxin", "Oxygen", "Cellular"], def: "Brute" }, Damage: { kind: "number", min: 0, max: 500, def: 50 }, Direction: dir },
    active: (p) => {
      const h = p.host!;
      const v = { Brute: h.getBruteLoss(), Burn: h.getFireLoss(), Toxin: h.toxLoss, Oxygen: h.oxyLoss, Cellular: h.cloneLoss }[String(p.extra["Damage Type"])] ?? 0;
      if (edge(p, above(p, v, Number(p.extra.Damage)))) p.sendCode();
    },
  },
  "sensor/voice": {
    settings: { "Sent Code": code(), Sentence: { kind: "text", def: "" }, "Inclusive Mode": { kind: "choice", choices: ["Inclusive", "Exclusive"], def: "Inclusive" } },
    hear: (p, text) => {
      const s = String(p.extra.Sentence);
      if (!s) return;
      if (p.extra["Inclusive Mode"] === "Exclusive" ? text === s : text.toLowerCase().includes(s.toLowerCase())) p.sendCode();
    },
  },
  // ---- rogue programs (what corrupted programs turn into) ----
  glitch: {},
  necrotic: {
    active: (p) => {
      p.host!.adjustBruteLoss(0.75);
      if (prob(1)) p.host!.toChat("<span class='warning'>You feel a mild ache from somewhere inside you.</span>");
    },
  },
  toxic: {
    active: (p) => {
      p.host!.adjustToxLoss(0.5);
      if (prob(1)) p.host!.toChat("<span class='warning'>You feel a bit sick.</span>");
    },
  },
  suffocating: {
    active: (p) => {
      p.host!.adjustOxyLoss(3);
      if (prob(1)) p.host!.toChat("<span class='warning'>You feel short of breath.</span>");
    },
  },
  brain_decay: { active: (p) => p.host!.adjustBrainLoss(1) },
  brain_misfire: {
    active: (p) => {
      if (!prob(10)) return;
      const h = p.host!;
      switch (rand(1, 4)) {
        case 1: hallucinate(h, pick(["Message", "Sound"]), ""); break;
        case 2: h.confused += 10; break;
        case 3: h.unconscious(rand(10, 30)); break;
        default: h.slurring += 10;
      }
    },
  },
  skin_decay: {
    active: (p) => {
      p.host!.adjustBruteLoss(0.25);
      if (prob(5)) {
        const part = pick(["head", "chest", "right arm", "left arm", "right leg", "left leg"]);
        p.host!.visibleMessage(`<span class='warning'>${escapeHtml(p.host!.name)} scratches their ${part}.</span>`, `<span class='warning'>Your ${part} itches. ${p.host!.incapacitated() ? "" : "You scratch it."}</span>`);
      }
    },
  },
  nerve_decay: {
    active: (p) => {
      const h = p.host!;
      if (prob(5)) {
        h.toChat("<span class='warning'>You feel unbalanced!</span>");
        h.confused += 10;
      } else if (prob(4)) {
        h.toChat("<span class='warning'>You can't feel your hands!</span>");
        h.dropAllHeld();
      } else if (prob(4)) {
        h.toChat("<span class='warning'>You can't feel your legs!</span>");
        h.paralyze(30);
      }
    },
  },
};
function armor(h: Living, mods: Record<string, number>) {
  for (const [k, v] of Object.entries(mods)) h.armorMods[k] = (h.armorMods[k] ?? 0) + v;
}

/** The little bit of original hallucination we can fake without a whole hallucination system */
function hallucinate(h: Living, kind: string, details: string) {
  switch (kind) {
    case "Message": {
      const who = world.mobsInView(h, 7).filter((m) => m !== h && m instanceof Living);
      const speaker = who.length ? pick(who).name : "someone";
      h.toChat(`<span class='game say'><span class='name'>${escapeHtml(speaker)}</span> <span class='message'>says, "${escapeHtml(details || pick(["I'm watching you...", "Get out of my head!", `${h.name}!`, "Help!", "Did you hear that?"]))}"</span></span>`);
      break;
    }
    case "Sound":
      h.client?.sendSound({ file: pick(["sound/machines/airlock", "sound/effects/explosion1", "sound/machines/twobeep", "sound/voice/beepsky/freeze", "sound/effects/glassbr1"]), volume: 50 });
      break;
    case "Station Message":
      h.toChat(`<h1 class='alert'>${escapeHtml(details || "Biohazard Alert")}</h1><span class='alert'>Confirmed outbreak of level 5 biohazard aboard ${escapeHtml(stationName())}. All personnel must contain the outbreak.</span>`);
      h.client?.sendSound({ file: "sound/ai/outbreak5", volume: 50 });
      break;
    case "Fire":
      h.toChat("<span class='userdanger'>You're set on fire!</span>");
      h.jitteriness += 10;
      break;
    case "Shock":
      h.toChat("<span class='userdanger'>You feel a powerful shock course through your body!</span>");
      h.stun(20);
      break;
  }
}

// ---- programs ----
const PROGRAM_ROOT = "/datum/nanite_program";
export const programKey = (path: string) => path.slice(PROGRAM_ROOT.length + 1);

export class NaniteProgram {
  path: string;
  name: string;
  desc: string;
  useRate: number;
  unique: boolean;
  canTrigger: boolean;
  triggerCost: number;
  triggerCooldown: number;
  rogueTypes: string[];
  nextTrigger = 0;
  timerCounter = 0;
  passiveEnabled = false;
  activated = true;
  activationDelay = 0;
  timer = 0;
  timerType: TimerType = TimerType.Deactivate;
  activationCode = 0;
  deactivationCode = 0;
  killCode = 0;
  triggerCode = 0;
  extra: Record<string, number | string> = {};
  /** per-instance scratch (sensor edges, cooldowns, copied access) */
  state: Record<string, unknown> = {};
  nanites!: Nanites;
  host: Living | null = null;
  constructor(path: string) {
    this.path = path;
    const v = resolvedVars(path) as Record<string, unknown>;
    this.name = String(v.name ?? "Generic Nanite Program");
    this.desc = String(v.desc ?? "");
    this.useRate = Number(v.useRate ?? 0);
    this.unique = v.unique !== false && v.unique !== 0;
    this.canTrigger = !!v.canTrigger;
    this.triggerCost = Number(v.triggerCost ?? 0);
    this.triggerCooldown = Number(v.triggerCooldown ?? 50);
    this.rogueTypes = (Array.isArray(v.rogueTypes) ? v.rogueTypes : []).map((r) => (typeof r === "string" ? r : (r as { $type?: string })?.$type ?? "")).filter((r): r is string => !!r && typeExists(r));
    if (!this.rogueTypes.length && !path.endsWith("/glitch")) this.rogueTypes = [`${PROGRAM_ROOT}/glitch`];
    for (const [k, s] of Object.entries(this.behaviour.settings ?? {})) this.extra[k] = s.def;
  }
  get behaviour(): Behaviour {
    return B[programKey(this.path)] ?? {};
  }
  get settings() {
    return this.behaviour.settings ?? {};
  }
  copy(): NaniteProgram {
    const n = new NaniteProgram(this.path);
    this.copyProgramming(n, true);
    return n;
  }
  copyProgramming(t: NaniteProgram, copyActivated = true) {
    if (copyActivated) t.activated = this.activated;
    t.activationDelay = this.activationDelay;
    t.timer = this.timer;
    t.timerType = this.timerType;
    t.activationCode = this.activationCode;
    t.deactivationCode = this.deactivationCode;
    t.killCode = this.killCode;
    t.triggerCode = this.triggerCode;
    if (t.path === this.path) t.extra = { ...this.extra };
  }
  onAdd(n: Nanites) {
    this.nanites = n;
    if (n.host) {
      this.host = n.host;
      if (this.activated) this.activate();
    }
  }
  toggle() {
    if (this.activated) this.deactivate();
    else this.activate();
  }
  activate() {
    this.activated = true;
    this.timerCounter = this.activationDelay;
  }
  deactivate() {
    if (this.passiveEnabled) this.disablePassive();
    this.activated = false;
  }
  enablePassive() {
    this.passiveEnabled = true;
    if (this.host) this.behaviour.enable?.(this);
  }
  disablePassive() {
    this.passiveEnabled = false;
    if (this.host) this.behaviour.disable?.(this);
  }
  process() {
    this.timerCounter++;
    if (this.activationDelay) {
      if (this.activated && this.timerCounter < this.activationDelay) this.deactivate();
      else if (!this.activated && this.timerCounter >= this.activationDelay) this.activate();
    }
    if (!this.activated || !this.host) return;
    if (this.timer && this.timerCounter > this.timer) {
      if (this.timerType === TimerType.Deactivate) return this.deactivate();
      if (this.timerType === TimerType.SelfDelete) return this.remove();
      if (this.canTrigger && this.timerType === TimerType.Trigger) {
        this.trigger();
        this.timerCounter = this.activationDelay;
      } else if (this.timerType === TimerType.Reset) this.timerCounter = 0;
    }
    const b = this.behaviour;
    if ((b.check ? b.check(this) : true) && this.nanites.consume(this.useRate)) {
      if (!this.passiveEnabled) this.enablePassive();
      b.active?.(this);
    } else if (this.passiveEnabled) this.disablePassive();
  }
  trigger(message?: string) {
    if (!this.activated || !this.host || world.time < this.nextTrigger) return false;
    if (!this.nanites.consume(this.triggerCost)) return false;
    this.nextTrigger = world.time + this.triggerCooldown;
    this.behaviour.trigger?.(this, message);
    return true;
  }
  sendCode() {
    const c = Number(this.extra["Sent Code"]) || 0;
    if (this.activated && c && this.host) naniteOf(this.host)?.receiveSignal(c, `a ${this.name} program`);
  }
  remove() {
    if (this.host) {
      if (this.activated) this.deactivate();
      if (this.passiveEnabled) this.disablePassive();
    }
    const n = this.nanites;
    if (n) n.programs = n.programs.filter((p) => p !== this);
    relays.delete(this);
    this.host = null;
  }
  softwareError(kind = rand(1, 5)) {
    switch (kind) {
      case 1:
        return this.remove();
      case 2:
        this.activationCode = this.deactivationCode = this.killCode = this.triggerCode = 0;
        return;
      case 3:
        return this.toggle();
      case 4:
        if (this.canTrigger) this.trigger();
        return;
      default: {
        if (!this.rogueTypes.length) return this.remove();
        const rogue = new NaniteProgram(pick(this.rogueTypes));
        const n = this.nanites;
        this.remove();
        n.addProgram(rogue, this);
      }
    }
  }
  onEmp(severity: number) {
    if (!this.behaviour.empImmune && prob(80 / severity)) this.softwareError();
  }
  onShock() {
    if (this.behaviour.shockImmune) return;
    if (prob(10)) this.softwareError();
    else if (prob(33)) this.remove();
  }
  receiveSignal(c: number, source: string) {
    if (!this.host) return;
    const h = this.host;
    if (this.activationCode && c === this.activationCode && !this.activated) {
      this.activate();
      investigateLog(h, `'s ${this.name} nanite program was activated by ${source} with code ${c}.`, InvestigateSubject.Nanites);
    } else if (this.deactivationCode && c === this.deactivationCode && this.activated) {
      this.deactivate();
      investigateLog(h, `'s ${this.name} nanite program was deactivated by ${source} with code ${c}.`, InvestigateSubject.Nanites);
    }
    if (this.canTrigger && this.triggerCode && c === this.triggerCode) {
      this.trigger();
      investigateLog(h, `'s ${this.name} nanite program was triggered by ${source} with code ${c}.`, InvestigateSubject.Nanites);
    }
    if (this.killCode && c === this.killCode) {
      investigateLog(h, `'s ${this.name} nanite program was deleted by ${source} with code ${c}.`, InvestigateSubject.Nanites);
      this.remove();
    }
  }
  /** for the UIs (original nanite_ui_data / disk data) */
  data(level = 4) {
    const d: Record<string, unknown> = { name: this.name, desc: this.desc };
    if (level >= 2) Object.assign(d, { activated: this.activated, useRate: this.useRate, canTrigger: this.canTrigger, triggerCost: this.triggerCost, triggerCooldown: this.triggerCooldown / 10 });
    if (level >= 3) Object.assign(d, { activationDelay: this.activationDelay, timer: this.timer, timerType: TIMER_NAMES[this.timerType], extra: Object.entries(this.settings).map(([k, s]) => ({ name: k, value: this.extra[k], kind: s.kind, choices: s.choices ?? null })) });
    if (level >= 4) Object.assign(d, { activationCode: this.activationCode, deactivationCode: this.deactivationCode, killCode: this.killCode, triggerCode: this.triggerCode });
    return d;
  }
  /** The programmer/remote setting an extra setting. Clamps to the original limits */
  setExtra(name: string, value: unknown) {
    const s = this.settings[name];
    if (!s) return false;
    if (s.kind === "number") this.extra[name] = Math.max(s.min ?? 0, Math.min(s.max ?? 9999, Math.round(Number(value) || 0)));
    else if (s.kind === "choice") {
      if (!s.choices!.includes(String(value))) return false;
      this.extra[name] = String(value);
    } else this.extra[name] = String(value ?? "").replace(/[<>]/g, "").slice(0, 1024);
    return true;
  }
}

// ---- the component ----
const hosts = new WeakMap<Living, Nanites>();
const processing = new Set<Nanites>();
export const monitored = new Set<Living>();
const relays = new Set<NaniteProgram>();
export const naniteOf = (m: Living) => hosts.get(m) ?? null;

export class Nanites {
  host: Living | null;
  volume = 100;
  max = 500;
  regen = 0.5;
  safety = 50;
  cloudId = 0;
  nextSync = 0;
  programs: NaniteProgram[] = [];
  maxPrograms = NANITE_PROGRAM_LIMIT;
  stealth = false;
  constructor(host: Living | null, amount = 100, cloud = 0) {
    this.host = host;
    this.volume = amount;
    this.cloudId = cloud;
  }
  process() {
    this.adjust(this.regen);
    if (!this.host) return;
    for (const p of [...this.programs]) p.process();
    if (this.cloudId && world.time > this.nextSync) {
      this.cloudSync();
      this.nextSync = world.time + NANITE_SYNC_DELAY;
    }
  }
  /** copy another set of nanites' programs onto ours (original sync) */
  sync(source: Nanites, fullOverwrite = true, copyActivation = false) {
    const toRemove = new Set(this.programs);
    const toAdd = [...source.programs];
    for (const p of this.programs) {
      const i = toAdd.findIndex((s) => s.path === p.path);
      if (i < 0) continue;
      toRemove.delete(p);
      toAdd[i].copyProgramming(p, copyActivation);
      toAdd.splice(i, 1);
    }
    if (fullOverwrite) for (const p of toRemove) p.remove();
    for (const s of toAdd) this.addProgram(s.copy());
  }
  cloudSync() {
    const b = cloudBackups.get(this.cloudId);
    if (b) this.sync(b);
  }
  addProgram(p: NaniteProgram, source: NaniteProgram | null = null) {
    for (const x of [...this.programs]) if (x.unique && x.path === p.path) x.remove();
    if (this.programs.length >= this.maxPrograms) return false;
    if (source) source.copyProgramming(p);
    this.programs.push(p);
    p.onAdd(this);
    return true;
  }
  consume(amount: number, force = false) {
    if (!force && this.safety && this.volume - amount < this.safety) return false;
    this.adjust(-amount);
    return this.volume > 0;
  }
  adjust(amount: number) {
    this.volume = Math.max(0, Math.min(this.max, this.volume + amount));
    if (this.volume <= 0) this.remove(); // Ran out
  }
  remove() {
    for (const p of [...this.programs]) p.remove();
    processing.delete(this);
    if (this.host && hosts.get(this.host) === this) {
      hosts.delete(this.host);
      monitored.delete(this.host);
    }
  }
  receiveSignal(c: number, source = "an unidentified source") {
    for (const p of [...this.programs]) p.receiveSignal(c, source);
  }
  receiveComm(commCode: number, message: string, source = "an unidentified source") {
    for (const p of [...this.programs]) {
      if (!p.path.includes("/triggered/comm/") || !p.activated) continue;
      const cc = Number(p.extra["Comm Code"]) || 0;
      if (!cc || cc !== commCode) continue;
      if (this.host) investigateLog(this.host, `'s ${p.name} nanite program was messaged by ${source} with comm code ${commCode} and message '${message}'.`, InvestigateSubject.Nanites);
      p.trigger(message);
    }
  }
  /** Original nanite_scan */
  scan(user: Mob, full: boolean) {
    if (!full) {
      if (this.stealth) return false;
      user.toChat("<span class='notice'><b>Nanites Detected</b></span>");
      user.toChat(`<span class='notice'>Saturation: ${Math.round(this.volume)}/${this.max}</span>`);
      return true;
    }
    const l = ["<span class='info'>NANITES DETECTED</span>", "<span class='info'>================</span>", `<span class='info'>Saturation: ${Math.round(this.volume)}/${this.max}</span>`, `<span class='info'>Safety Threshold: ${this.safety}</span>`, `<span class='info'>Cloud ID: ${this.cloudId || "Disabled"}</span>`, "<span class='info'>================</span>", "<span class='info'>Program List:</span>"];
    if (this.stealth) l.push("<span class='alert'>%#$ENCRYPTED&^@</span>");
    else for (const p of this.programs) l.push(`<span class='info'><b>${escapeHtml(p.name)}</b> | ${p.activated ? "Active" : "Inactive"}</span>`);
    user.toChat(l.join("<br>"));
    return true;
  }
  data(level = 4) {
    return { volume: Math.round(this.volume), max: this.max, regen: this.regen, safety: this.safety, cloudId: this.cloudId, stealth: this.stealth, programs: this.programs.map((p, i) => ({ id: i, ...p.data(level) })) };
  }
}

/** Original AddComponent(/datum/component/nanites, amount): stacks onto existing nanites */
export function addNanites(m: Living, amount = 100, cloud = 0): Nanites {
  const have = hosts.get(m);
  if (have) {
    have.adjust(amount);
    return have;
  }
  const n = new Nanites(m, amount, cloud);
  hosts.set(m, n);
  processing.add(n);
  if (cloud) n.cloudSync();
  return n;
}

// ---- cloud backups (original datum/nanite_cloud_backup, owned by a cloud controller) ----
export interface CloudBackup {
  id: number;
  nanites: Nanites;
  owner: Atom;
}
export const cloudBackups = new Map<number, Nanites>();
export function createBackup(id: number) {
  if (cloudBackups.has(id)) return null;
  const n = new Nanites(null, 500);
  cloudBackups.set(id, n);
  return n;
}

// ---- relays ----
export function relaySignal(c: number, channel: number, source: string) {
  for (const r of relays) if (r.activated && r.host && Number(r.extra["Relay Channel"]) === channel) naniteOf(r.host)?.receiveSignal(c, source);
}
export function relayComm(commCode: number, channel: number, message: string, source: string) {
  for (const r of relays) if (r.activated && r.host && Number(r.extra["Relay Channel"]) === channel) naniteOf(r.host)?.receiveComm(commCode, message, source);
}

// ---- research: original /datum/design/nanites ----
export interface NaniteDesign {
  id: string;
  name: string;
  desc: string;
  program: string;
  category: string;
}
export const naniteDesigns = new Map<string, NaniteDesign>();
export function loadNaniteDesigns() {
  for (const p of subtypesOf("/datum/design/nanites")) {
    const v = resolvedVars(p) as Record<string, unknown>;
    const prog = (v.programType as { $type?: string } | undefined)?.$type ?? (typeof v.programType === "string" ? v.programType : "");
    if (typeof v.id !== "string" || !prog || !typeExists(prog)) continue;
    naniteDesigns.set(v.id, { id: v.id, name: String(v.name ?? v.id), desc: String(v.desc ?? ""), program: prog, category: (Array.isArray(v.category) ? String(v.category[0]) : "Utility Nanites") });
  }
  return naniteDesigns.size;
}

// ---- the subsystem (original SSnanites, 1 second) ----
class NaniteSubsystem extends Subsystem {
  override name = "Nanites";
  override wait = 10;
  override priority = 15;
  override fire() {
    for (const n of [...processing]) {
      if (!n.host || n.host.destroyed) {
        n.remove();
        continue;
      }
      n.process();
    }
  }
}
export const SSnanites = Master.add(new NaniteSubsystem());

// ---- hooks into the rest of the game ----
world.events.on("mobEmp", (m: Living, severity: number) => {
  const n = naniteOf(m);
  if (!n) return;
  n.volume *= 0.6 + Math.random() * 0.3;
  n.adjust(-rand(5, 50));
  if (prob(40 / severity)) n.cloudId = 0;
  for (const p of [...n.programs]) p.onEmp(severity);
});
// COMSIG_LIVING_ELECTROCUTE_ACT: sent at the start of every electrocute_act()
world.events.on("electrocuteAct", (m: Living) => {
  const n = naniteOf(m);
  if (!n) return;
  n.volume *= 0.45 + Math.random() * 0.35;
  n.adjust(-rand(5, 50));
  for (const p of [...n.programs]) p.onShock();
});
world.events.on("mobDeath", (m: Living) => {
  const n = naniteOf(m);
  if (n) for (const p of [...n.programs]) if (p.activated) p.behaviour.death?.(p);
});
world.events.on("mobAccess", (m: Living, out: { access: number[] }) => {
  const n = naniteOf(m);
  const p = n?.programs.find((x) => x.path.endsWith("/triggered/access"));
  if (p?.activated && Array.isArray(p.state.access)) out.access = [...new Set([...out.access, ...(p.state.access as number[])])];
});
world.events.on("healthScan", (m: Living, lines: string[]) => {
  const n = naniteOf(m);
  if (n && !n.stealth) lines.push(`<span class='notice'><b>Nanites Detected</b> - Saturation: ${Math.round(n.volume)}/${n.max}</span>`);
});
// Voice sensors hear their host's surroundings
world.events.on("hear", (speaker: Atom, text: string) => {
  for (const n of processing) {
    if (!n.host || n.host.stat === Stat.Dead) continue;
    const h = n.host;
    if (Math.max(Math.abs(h.x - speaker.x), Math.abs(h.y - speaker.y)) > 7 || h.z !== speaker.z) continue;
    for (const p of n.programs) if (p.activated && p.behaviour.hear) p.behaviour.hear(p, text);
  }
});


// The cult as a team. Ported from modules/antagonists/cult/cult_comms.dm and the team half of cult.dm:
// Communion between cultists, electing a Master (Final Reckoning, blood marks, Eldritch Pulse), the
// blood sense alert, and the red eyes and halos that give a large cult away.
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { Effect } from "../effects/effects";
import { beam } from "../effects/beam";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { speak } from "../speech";
import { pollGroup } from "../ghost_poll";
import { registerUI } from "../ui";
import { SSticker } from "../ticker";
import { log, LogCategory } from "../../log";
import { pick, timeText } from "../util";
import { isCultist, cultState } from "./cult";
import { Soulstone } from "./constructs";
import { CultStructure } from "./cult_structures";
import type { Player } from "../../net/player";

const e = escapeHtml;
const ICON = "icons/mob/actions/actions_cult";
/** CULT_POLL_WAIT: nobody gets elected in the first four minutes */
export const CULT_POLL_WAIT = 2400;
const CULT_RISEN = 0.2;
const CULT_ASCENDENT = 0.4;

/** Every living cultist with a player behind them */
function cultists(): Living[] {
  return [...world.players].map((p) => p.mob).filter((m): m is Living => m instanceof Living && isCultist(m));
}
const playerOf = (m: Mob) => [...world.players].find((p) => p.mob === m) ?? null;

// ---- Communion ----
export function cultistCommune(user: Living, message: string) {
  message = message.trim().slice(0, 512);
  if (!message || !isCultist(user)) return;
  speak(user, `O bidai nabora se${pick(["'", "`"])}sma!`, "whisper");
  speak(user, message, "whisper");
  const master = cultState.master === user;
  const title = master ? "Master" : user instanceof Human ? "Acolyte" : "Construct";
  const span = master ? "cultlarge" : "cult italic";
  const shown = user.name === user.realName ? e(user.name) : `${e(user.realName)} (as ${e(user.name)})`;
  broadcastToCult(`<span class='${span}'><b>${title} ${shown}:</b> ${e(message)}</span>`);
  log(LogCategory.Say, `CULT ${user.ckey}/${user.name}: ${message}`);
}
/** Spiritual Communion: an ascended spirit speaking to the cult */
export function spiritCommune(ghost: Mob, message: string) {
  message = message.trim().slice(0, 512);
  if (!message) return;
  broadcastToCult(`<span class='cult bold italic'>The ${e(ghost.name)}: ${e(message)}</span>`);
  log(LogCategory.Say, `CULT SPIRIT ${ghost.ckey}/${ghost.name}: ${message}`);
}
function broadcastToCult(msg: string) {
  for (const p of world.players) {
    const m = p.mob;
    if (!m) continue;
    if (isCultist(m)) m.toChat(msg);
    else if (m instanceof Observer) m.toChat(msg);
  }
}

// ---- the actions every cultist gets ----
function grantCultActions(m: Living) {
  m.addAction({ id: "cult_comm", name: "Communion", icon: ICON, state: "cult_comms", bg: "bg_demon", theme: "cult", use: () => openCommune(m, "commune") });
  if (m instanceof Human && !cultState.master && !cultState.voteCalled) m.addAction({ id: "cult_vote", name: "Assert Leadership", icon: ICON, state: "cultvote", bg: "bg_demon", theme: "cult", use: () => confirmLeadership(m) });
  if (cultState.risen) rise(m);
  if (cultState.ascendent) ascend(m);
  checkSize();
}
function openCommune(m: Mob, action: string) {
  m.client?.openWindow({ id: "cultcommune", kind: "textinput", title: "Voice of Blood", width: 360, height: 180, data: { ui: "cultcomms", action, arg: "text", prompt: "Please choose a message to tell to the other acolytes.", maxLength: 512 } });
}
world.events.on("cultistGained", (m: Mob) => {
  if (m instanceof Living) grantCultActions(m);
});
world.events.on("cultistLost", (m: Mob) => {
  for (const id of ["cult_comm", "cult_vote", "cult_reckoning", "cult_mark", "cult_pulse"]) m.removeAction(id);
  if (m instanceof Human) {
    m.eyeColor = eyeColors.get(m) ?? m.eyeColor;
    halos.delete(m);
    m.updateIcon();
  }
  if (cultState.master === m) cultState.master = null;
});

// ---- electing a master ----
function confirmLeadership(m: Human) {
  if (cultState.voteCalled || cultState.master) return;
  m.client?.openWindow({ id: "picker:cultvote", kind: "picker", title: "The mantle of leadership is heavy. Success in this role requires an expert level of communication and experience. Are you sure?", width: 360, height: 200, data: { ui: "cultcomms", action: "vote", arg: "choice", options: [{ id: "yes", name: "Yes" }, { id: "no", name: "No" }] } });
}
export async function pollCultists(nominee: Human): Promise<boolean> {
  const since = (Date.now() - SSticker.roundStartedAt) / 100;
  if (since < CULT_POLL_WAIT) {
    nominee.toChat(`It would be premature to select a leader while everyone is still settling in, try again in ${timeText((CULT_POLL_WAIT - since) * 100)}.`);
    return false;
  }
  // Somebody's trying to be master; nobody else gets to try
  cultState.voteCalled = true;
  for (const c of cultists()) {
    c.removeAction("cult_vote");
    if (c.incapacitated()) continue;
    c.client?.sendSound({ file: "sound/hallucinations/im_here1.ogg", volume: 100 });
    c.toChat(`<span class='cultlarge'>Acolyte ${e(nominee.name)} has asserted that they're worthy of leading the cult. A vote will be called shortly.</span>`);
  }
  await new Promise((r) => setTimeout(r, process.env.VMSTATION_ENV === "testing" ? 10 : 10_000));
  const asked: Player[] = [];
  for (const c of cultists()) {
    if (c === nominee || c.incapacitated()) continue;
    c.client?.sendSound({ file: "sound/magic/exit_blood.ogg", volume: 100 });
    const p = playerOf(c);
    if (p) asked.push(p);
  }
  const yes = await pollGroup(`${nominee.name} seeks to lead your cult, do you support them?`, asked, 30);
  const fail = (msg: string) => {
    cultState.voteCalled = false;
    for (const c of cultists()) {
      if (c instanceof Human && !cultState.master) c.addAction({ id: "cult_vote", name: "Assert Leadership", icon: ICON, state: "cultvote", bg: "bg_demon", theme: "cult", use: () => confirmLeadership(c) });
      if (!c.incapacitated()) c.toChat(`<span class='cultlarge'>${msg}</span>`);
    }
    return false;
  };
  if (nominee.destroyed || nominee.incapacitated()) return fail(`${e(nominee.name)} has died in the process of attempting to win the cult's support!`);
  if (!playerOf(nominee)) return fail(`${e(nominee.name)} has gone catatonic in the process of attempting to win the cult's support!`);
  if (yes.length <= asked.length * 0.5) return fail(`${e(nominee.name)} could not win the cult's support and shall continue to serve as an acolyte.`);
  makeMaster(nominee);
  for (const c of cultists()) {
    c.removeAction("cult_vote");
    if (!c.incapacitated()) c.toChat(`<span class='cultlarge'>${e(nominee.name)} has won the cult's support and is now their master. Follow their orders to the best of your ability!</span>`);
  }
  return true;
}
export function makeMaster(h: Human) {
  cultState.master = h;
  log(LogCategory.Game, `${h.ckey} became the cult's master`);
  h.toChat("<span class='cultlarge'>You are the cult's Master</span>. As the cult's Master, you have a unique title and loud voice when communicating, are capable of marking targets, such as a location or a noncultist, to direct the cult to them, and, finally, you are capable of summoning the entire living cult to your location <b><i>once</i></b>.");
  h.toChat("Use these abilities to direct the cult to victory at any cost.");
  if (!cultState.reckoningComplete) h.addAction({ id: "cult_reckoning", name: "Final Reckoning", icon: ICON, state: "sintouch", bg: "bg_demon", theme: "cult", use: () => void finalReckoning(h) });
  h.addAction({ id: "cult_mark", name: "Mark Target", icon: ICON, state: "cult_mark", bg: "bg_demon", theme: "cult", use: () => toggleMarking(h) });
  h.addAction({ id: "cult_pulse", name: "Eldritch Pulse", icon: "icons/mob/actions/actions_spells", state: "arcane_barrage", bg: "bg_demon", theme: "cult", use: () => togglePulse(h) });
}
const masterActive = () => ![...world.atoms.values()].some((a) => a.isType("/obj/singularity/narsie") && !a.destroyed);

// The master's death rattle
world.events.on("mobDeath", (m: Mob) => {
  if (m !== cultState.master || !masterActive()) return;
  const area = m.getTurf()?.area.name ?? "somewhere";
  for (const c of cultists()) {
    c.client?.sendSound({ file: "sound/hallucinations/veryfar_noise.ogg", volume: 100 });
    c.toChat(`<span class='cultlarge'>The Cult's Master, ${e(m.name)}, has fallen in ${e(area)}!</span>`);
  }
});

// ---- Final Reckoning: the whole cult, here, once ----
const RECKONING_CHANTS = ["C'arta forbici!", "Pleggh e'ntrath!", "Barhah hra zar'garis!", "N'ath reth sh'yro eth d'rekkathnor!!!"];
export async function finalReckoning(master: Human) {
  if (cultState.master !== master || cultState.reckoningComplete || !masterActive()) return;
  for (let i = 1; i <= 4; i++) {
    speak(master, RECKONING_CHANTS[i - 1]);
    if (i > 1) master.playSound("sound/magic/clockwork/narsie_attack.ogg", 25 + 25 * (i - 1), true);
    const here = master.getTurf();
    if (!here) return;
    const destinations = [...world.turfsInRange(here, 1)].filter((t) => t !== here && !t.density && !t.contents.some((c) => c.density && (c as Movable).anchored));
    if (!destinations.length) return master.toChat("<span class='warning'>You need more space to summon your cult!</span>");
    if (!(await master.doAfter(30, master))) return;
    for (const c of cultists()) {
      if (c.stat === Stat.Dead) continue;
      const loc = c.getTurf();
      if (!loc) continue;
      switch (i) {
        case 1:
          world.spawn("/obj/effect/temp_visual/cult/sparks", loc, { dir: c.dir });
          loc.playSound("sparks", 50, true);
          break;
        case 2:
          world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase/out", loc, { dir: c.dir });
          loc.playSound("sparks", 75, true);
          break;
        case 3:
          world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase", loc, { dir: c.dir });
          loc.playSound("sparks", 100, true);
          break;
        case 4: {
          loc.playSound("sound/magic/exit_blood.ogg", 100, true);
          if (c === master) break;
          const final = pick(destinations);
          if (c.loc instanceof Soulstone) c.loc.releaseShades(master);
          c.dir = 2;
          world.spawn("/obj/effect/temp_visual/cult/blood", final);
          c.addTimer(() => {
            const from = c.getTurf();
            if (from) world.spawn("/obj/effect/temp_visual/cult/blood/out", from);
            c.forceMove(final);
          }, 10);
        }
      }
    }
  }
  cultState.reckoningComplete = true;
  master.removeAction("cult_reckoning");
  log(LogCategory.Game, `${master.ckey} performed the Final Reckoning`);
}

// ---- blood marks ----
defineType("/obj/effect/cult_mark", "/obj/effect", { name: "blood mark", icon: "icons/effects/cult_target.dmi", iconState: "glow", mouseOpacity: 0 });
/** The mark only the cult can see, following its target about */
export class CultMark extends Effect {
  override type = "/obj/effect/cult_mark";
  target: Atom | null = null;
  override initialize() {
    super.initialize();
    this.icon = "icons/effects/cult_target.dmi";
    this.iconState = "glow";
    this.layer = 4.1;
    this.follow();
  }
  visibleTo(m: Mob) {
    return isCultist(m) || m instanceof Observer;
  }
  follow() {
    if (this.destroyed) return;
    const t = this.target?.getTurf();
    if (this.target && (this.target.destroyed || !t)) return void clearBloodTarget(true);
    if (t && t !== this.loc) this.forceMove(t);
    this.addTimer(() => this.follow(), 2);
  }
}
let mark: CultMark | null = null;
let markExpiry: ReturnType<typeof setTimeout> | null = null;
export function setBloodTarget(target: Atom, by: Atom, durationDs: number, announce = true) {
  const t = target.getTurf();
  if (!t) return false;
  cultState.bloodTarget = target;
  mark = world.spawn<CultMark>("/obj/effect/cult_mark", t);
  mark.target = target;
  if (announce) for (const c of cultists()) {
    if (c.stat === Stat.Dead) continue;
    c.toChat(`<span class='cultlarge'><b>${e(by.name)} has marked ${e(target.name)} in the ${e(t.area.name)} as the cult's top priority, get there immediately!</b></span>`);
    c.client?.sendSound({ file: pick(["sound/hallucinations/over_here2.ogg", "sound/hallucinations/over_here3.ogg"]), volume: 75 });
  }
  log(LogCategory.Game, `${(by as Mob).ckey ?? by.name} marked ${target.name} as the cult's blood target`);
  if (markExpiry) clearTimeout(markExpiry);
  markExpiry = setTimeout(() => clearBloodTarget(true), durationDs * 100);
  return true;
}
export function clearBloodTarget(announce: boolean) {
  if (markExpiry) clearTimeout(markExpiry);
  markExpiry = null;
  if (announce && cultState.bloodTarget) for (const c of cultists()) if (c.stat !== Stat.Dead) c.toChat("<span class='cultlarge'><b>The blood mark has expired!</b></span>");
  cultState.bloodTarget = null;
  if (mark && !mark.destroyed) mark.qdel();
  mark = null;
}

/** Clicking is borrowed for a moment by the master's ranged rites */
const pending = new WeakMap<Mob, "mark" | "pulse">();
const cooldowns = new WeakMap<Mob, { mark: number; pulse: number; ghostmark: number }>();
const cd = (m: Mob) => {
  let c = cooldowns.get(m);
  if (!c) cooldowns.set(m, (c = { mark: 0, pulse: 0, ghostmark: 0 }));
  return c;
};
const throwees = new WeakMap<Mob, Movable>();
function toggleMarking(m: Human) {
  if (cultState.master !== m || !masterActive()) return;
  if (pending.get(m) === "mark") {
    pending.delete(m);
    return m.toChat("<span class='cult'>You cease the marking ritual.</span>");
  }
  if (cd(m).mark > Date.now()) return m.toChat(`<span class='cultlarge'><b>You need to wait ${timeText(cd(m).mark - Date.now())} before you can mark another target!</b></span>`);
  pending.set(m, "mark");
  m.toChat("<span class='cult'>You prepare to mark a target for your cult...</span>");
}
function togglePulse(m: Human) {
  if (cultState.master !== m || !masterActive()) return;
  if (pending.get(m) === "pulse") {
    pending.delete(m);
    throwees.delete(m);
    return m.toChat("<span class='cult'>You cease your preparations...</span>");
  }
  if (cd(m).pulse > Date.now()) return m.toChat(`<span class='cultlarge'><b>You need to wait ${timeText(cd(m).pulse - Date.now())} before you can pulse again!</b></span>`);
  pending.set(m, "pulse");
  m.toChat("<span class='cult'>You prepare to tear through the fabric of reality...</span>");
}
export function markTarget(m: Mob, target: Atom) {
  const here = m.getTurf();
  if (!here || !world.inView(m, target, 7)) return false;
  if (cultState.bloodTarget) {
    m.toChat("<span class='cult'>The cult has already designated a target!</span>");
    return false;
  }
  if (!setBloodTarget(target, m, 900)) return false;
  cd(m).mark = Date.now() + 120_000;
  pending.delete(m);
  m.toChat("<span class='cult'>The marking rite is complete! It will last for 90 seconds.</span>");
  return true;
}
/** Eldritch Pulse: seize a cultist or cult structure, then put it somewhere else within sight */
export function pulseClick(m: Mob, target: Atom) {
  if (!world.inView(m, target, 7)) return;
  const held = throwees.get(m);
  if (!held) {
    if (target === m || !((target instanceof Living && isCultist(target)) || target instanceof CultStructure)) return;
    throwees.set(m, target as Movable);
    m.client?.sendSound({ file: "sound/weapons/thudswoosh.ogg", volume: 100 });
    m.toChat(`<span class='cult'><b>You reach through the veil with your mind's eye and seize ${e(target.name)}!</b></span>`);
    return;
  }
  const from = held.getTurf();
  const to = target.getTurf();
  if (!from || !to || held.destroyed) return void throwees.delete(m);
  world.spawn("/obj/effect/temp_visual/cult/sparks", from, { dir: m.dir });
  if (from.z !== to.z || Math.max(Math.abs(from.x - to.x), Math.abs(from.y - to.y)) >= 16) return;
  to.playSound("sound/magic/exit_blood.ogg", 50);
  beam(held, to, "sendbeam", "icons/effects/beam.dmi", 4);
  held.forceMove(to);
  world.spawn("/obj/effect/temp_visual/cult/sparks", to, { dir: m.dir });
  throwees.delete(m);
  pending.delete(m);
  cd(m).pulse = Date.now() + 15_000;
  m.toChat(`<span class='cult'>A pulse of blood magic surges through you as you shift ${e(held.name)} through time and space.</span>`);
}
world.events.on("preClick", (user: Mob, target: Atom, result: { handled: boolean }) => {
  const mode = pending.get(user);
  if (!mode) return;
  if (user instanceof Living && user.incapacitated()) {
    pending.delete(user);
    return;
  }
  result.handled = true;
  if (mode === "mark") markTarget(user, target);
  else pulseClick(user, target);
});

// ---- the spirits of the cult (Spirit Realm's ascension) ----
function ghostMark(g: Observer) {
  const c = cd(g);
  if (cultState.bloodTarget) {
    if (c.ghostmark > Date.now()) {
      clearBloodTarget(false);
      return g.toChat("<span class='cult bold'>You have cleared the cult's blood target!</span>");
    }
    return g.toChat("<span class='cult bold'>The cult has already designated a target!</span>");
  }
  if (c.ghostmark > Date.now()) return g.toChat("<span class='cult bold'>You aren't ready to place another blood mark yet!</span>");
  const target = g.orbiting ?? g.getTurf();
  if (!target || !setBloodTarget(target, g, 600)) return;
  c.ghostmark = Date.now() + 60_000;
  g.toChat(`<span class='cult bold'>You have marked ${e(target.name)} for the cult! It will last for ${timeText(60_000)}.</span>`);
  g.addTimer(() => {
    if (g.destroyed) return;
    g.client?.sendSound({ file: "sound/magic/enter_blood.ogg", volume: 100 });
    g.toChat("<span class='cult bold'>Your previous mark is gone - you are now ready to create a new blood mark.</span>");
  }, 600);
}
world.events.on("cultAscended", (g: Observer) => {
  g.addAction({ id: "cult_spirit_comm", name: "Spiritual Communion", icon: ICON, state: "cult_comms", bg: "bg_demon", theme: "cult", use: () => openCommune(g, "spirit") });
  g.addAction({ id: "cult_ghostmark", name: "Blood Mark your Target", icon: ICON, state: "cult_mark", bg: "bg_demon", theme: "cult", use: () => ghostMark(g) });
});

// ---- a growing cult can't hide: red eyes, then halos ----
const eyeColors = new WeakMap<Human, string>();
const halos = new WeakMap<Human, string>();
export function checkSize() {
  if (cultState.ascendent) return;
  let alive = 0;
  let cult = 0;
  for (const p of world.players) {
    const m = p.mob;
    if (!m || m.stat === Stat.Dead || m instanceof Observer || !(m instanceof Living)) continue;
    if (isCultist(m)) cult++;
    else alive++;
  }
  const ratio = alive ? cult / alive : cult ? Infinity : 0;
  if (ratio > CULT_RISEN && !cultState.risen) {
    cultState.risen = true;
    for (const c of cultists()) {
      c.client?.sendSound({ file: "sound/hallucinations/i_see_you2.ogg", volume: 100 });
      c.toChat("<span class='cultlarge'>The veil weakens as your cult grows, your eyes begin to glow...</span>");
      c.addTimer(() => rise(c), 200);
    }
  }
  if (ratio > CULT_ASCENDENT && !cultState.ascendent) {
    cultState.ascendent = true;
    for (const c of cultists()) {
      c.client?.sendSound({ file: "sound/hallucinations/im_here1.ogg", volume: 100 });
      c.toChat("<span class='cultlarge'>Your cult is ascendent and the red harvest approaches - you cannot hide your true nature for much longer!!</span>");
      c.addTimer(() => ascend(c), 200);
    }
  }
}
export function rise(m: Mob) {
  if (!(m instanceof Human) || !isCultist(m) || eyeColors.has(m)) return;
  eyeColors.set(m, m.eyeColor);
  m.eyeColor = "#ff0000";
  m.updateIcon();
}
export function ascend(m: Mob) {
  if (!(m instanceof Human) || !isCultist(m) || halos.has(m)) return;
  const t = m.getTurf();
  if (t) world.spawn("/obj/effect/temp_visual/cult/sparks", t, { dir: m.dir });
  halos.set(m, pick(["halo1", "halo2", "halo3", "halo4", "halo5", "halo6"]));
  m.updateIcon();
}
world.events.on("humanOverlays", (h: Human, out: Overlay[]) => {
  const halo = halos.get(h);
  if (halo && isCultist(h)) out.push({ icon: "icons/effects/32x64.dmi", state: halo, layer: 18 });
});

// ---- blood sense: where the cult should be heading ----
const DIR_NAMES: Record<string, string> = { "0,1": "north", "0,-1": "south", "1,0": "east", "-1,0": "west", "1,1": "northeast", "-1,1": "northwest", "1,-1": "southeast", "-1,-1": "southwest" };
world.events.on("humanAlerts", (h: Human, out: { id: string; icon: string; state: string; name: string; desc: string }[]) => bloodSense(h, out));
// Constructs see it too, and a seeking construct follows its master instead
world.events.on("constructAlerts", (c: Mob, out: { id: string; icon: string; state: string; name: string; desc: string }[]) => bloodSense(c, out));
function bloodSense(h: Mob, out: { id: string; icon: string; state: string; name: string; desc: string }[]) {
  if (!isCultist(h)) return;
  const C = h as Mob & { seeking?: boolean; master?: Atom | null };
  const target = C.seeking && C.master ? C.master : cultState.bloodTarget;
  const tt = target?.getTurf();
  const here = h.getTurf();
  if (target && tt && here) {
    const dx = Math.sign(tt.x - here.x);
    const dy = Math.sign(tt.y - here.y);
    const where = tt.z !== here.z ? "on another level" : dx || dy ? `to the ${DIR_NAMES[`${dx},${dy}`]}` : "right here";
    out.push({ id: "bloodsense", icon: "icons/mob/screen_alert", state: "cult_sense", name: "Blood Sense", desc: `Your blood sense is leading you to ${e(target.name)}, ${where}.` });
    return;
  }
  if (cultState.target && !cultState.sacrificed) out.push({ id: "bloodsense", icon: "icons/mob/screen_alert", state: "runed_sense0", name: "Blood Sense", desc: `Nar'Sie demands that ${e(cultState.target.realName)} be sacrificed before the summoning ritual can begin.` });
  else out.push({ id: "bloodsense", icon: "icons/mob/screen_alert", state: "runed_sense1", name: "Blood Sense", desc: `The sacrifice is complete, summon Nar'Sie! The summoning can only take place in ${cultState.summonAreas.map((a) => world.areas.get(a)?.name ?? a).join(", ")}!` });
}

registerUI("cultcomms", async (p, action, params) => {
  const m = p.mob;
  if (!m) return;
  if (action === "commune" && m instanceof Living) return cultistCommune(m, String(params.text ?? ""));
  if (action === "spirit" && m instanceof Observer) return spiritCommune(m, String(params.text ?? ""));
  if (action === "vote" && params.choice === "yes" && m instanceof Human && isCultist(m) && !cultState.voteCalled && !cultState.master) await pollCultists(m);
});

registerType("/obj/effect/cult_mark", CultMark);

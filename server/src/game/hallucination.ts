// Hallucinations (modules/flufftext/Hallucination.dm and projectiles/projectile/special/hallucination.dm). A carbon
// with hallucination points loses one every life tick, and every 10 to 60 seconds sees, hears or feels something that
// isn't there: whispers from the person next to them, gunfights down the hall, bolts dropping on every door, a
// plasma flood, a stray bullet, their friends turning into monkeys, their own death. What they see is only theirs:
// the original drew it with client.images, here it's a per-viewer appearance layer (game.viewerAppearance) and
// effects that only the victim can see
import type { Appearance, Overlay } from "@vmstation/shared";
import { dirTo } from "@vmstation/shared";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Atom } from "../engine/atom";
import type { Turf } from "../engine/turf";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import type { Movable } from "../engine/movable";
import { registerType } from "../engine/registry";
import { ChatType } from "@vmstation/shared";
import { game } from "./hooks";
import { Living } from "./mobs/living";
import { createChatMessage, flickSpeechBubble } from "./runechat";
import { Human, Carbon } from "./mobs/human";
import { Observer } from "./mobs/observer";
import { Effect } from "./effects/effects";
import { OpenTurf, Space } from "./turfs/turfs";
import { atmosCanPass } from "./atmos/air";
import { jsonStrings, namesFile } from "./strings";
import { pick, prob, rand } from "./util";
import { warn } from "../log";
import { investigateLog, InvestigateSubject } from "./investigate";

const e = escapeHtml;
const CARDINALS = [1, 2, 4, 8];
const ALLDIRS = [1, 2, 4, 8, 5, 6, 9, 10];
const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const alive = (m: Mob) => !m.destroyed && m.stat !== Stat.Dead;

// ---- client.images: what one viewer alone sees ----
export interface ViewerImage {
  /** The atom (or turf) it's drawn on */
  on: Atom;
  /** override = TRUE: replaces how the atom looks */
  override?: Partial<Appearance>;
  /** Otherwise drawn on top of it */
  overlay?: Overlay;
  /** AA_MATCH_TARGET_OVERLAYS: an override that keeps the atom's own overlays */
  keepOverlays?: boolean;
}
const imagesOf = new Map<Mob, Set<ViewerImage>>();
export function addImage(viewer: Mob, img: ViewerImage) {
  let set = imagesOf.get(viewer);
  if (!set) imagesOf.set(viewer, (set = new Set()));
  set.add(img);
  img.on.changed();
  return img;
}
export function removeImage(viewer: Mob, img: ViewerImage | null | undefined) {
  if (!img) return;
  const set = imagesOf.get(viewer);
  if (!set?.delete(img)) return;
  if (!set.size) imagesOf.delete(viewer);
  img.on.changed();
}
/** An image deleted: off every client that had it */
export function removeImageEverywhere(img: ViewerImage) {
  for (const viewer of [...imagesOf.keys()]) removeImage(viewer, img);
}
game.viewerAppearance = (viewer, target, ap) => {
  const set = imagesOf.get(viewer);
  if (!set) return ap;
  let out = ap;
  for (const img of set) {
    if (img.on !== target) continue;
    if (out === ap) out = { ...ap };
    if (img.override) Object.assign(out, img.keepOverlays ? { turn: undefined, scale: undefined } : { overlays: undefined, turn: undefined, scale: undefined }, img.override);
    if (img.overlay) out.overlays = [...(out.overlays ?? []), img.overlay];
  }
  return out;
};

/** playsound_local(): a sound only they hear, from a place */
export function playSoundLocal(m: Mob, source: Atom | null, file: string, volume: number, vary = false) {
  const p = m.client;
  if (!p) return;
  const f = world.resolveSound(file).replace(/\.(ogg|wav)$/, "");
  const t = source?.getTurf();
  p.sendSound({ file: f, volume, vary, ...(t ? { x: t.x, y: t.y } : {}) });
}
const shakeCamera = (m: Mob, duration: number) => m.client?.sendFx({ kind: "shake", duration: duration * 100 } as never);

/** pick_list_replacements(HAL_LINES_FILE, key) */
let halLines: Record<string, string[]> | null = null;
function halLine(key: string) {
  halLines ??= jsonStrings<Record<string, string[]>>("hallucination.json");
  const lines = halLines;
  const expand = (s: string, d = 0): string => s.replace(/@pick\((\w+)\)/g, (_m, k: string) => (d < 4 && lines[k]?.length ? expand(pick(lines[k]), d + 1) : ""));
  return expand(pick(lines[key] ?? [""]));
}
const firstName = (m: Mob) => (m.realName || m.name).split(" ")[0];

/** A turf in a ring 5 to 8 tiles out: random_far_turf() */
function randomFarTurf(target: Mob): Turf | null {
  const first = pick([-8, -7, -6, -5, 5, 6, 7, 8]);
  const second = rand(-8, 8);
  const [dx, dy] = prob(50) ? [first, second] : [second, first];
  return world.turfAt(target.x + dx, target.y + dy, target.z) ?? null;
}
const floorsInView = (m: Mob) => [...world.turfsInRange(m.getTurf()!, 7)].filter((t) => t instanceof OpenTurf && !(t instanceof Space) && t.isType("/turf/open/floor"));

// ---- what's going on in someone's head ----
interface HalState {
  /** hal_screwyhud */
  screwyhud: "" | "crit" | "dead" | "healthy";
  /** Fake alerts, by alert category */
  alerts: Map<string, { state: string; name: string; desc: string }>;
  halitem: boolean;
  halimage: boolean;
  halbody: boolean;
}
const states = new WeakMap<Mob, HalState>();
function stateOf(m: Mob): HalState {
  let s = states.get(m);
  if (!s) states.set(m, (s = { screwyhud: "", alerts: new Map(), halitem: false, halimage: false, halbody: false }));
  return s;
}
/** set_screwyhud() */
export function setScrewyhud(m: Living, kind: HalState["screwyhud"]) {
  stateOf(m).screwyhud = kind;
  m.updateHud();
}
Living.screwyhudOf = (m) => states.get(m)?.screwyhud ?? "";
// The health doll lies too
const baseHealthHud = Living.prototype.healthHud;
Living.prototype.healthHud = function (this: Living) {
  const s = states.get(this)?.screwyhud;
  if (s === "crit" && this.stat !== Stat.Dead) return { state: "health6", value: 0 };
  if (s === "dead") return { state: "health7", value: 0 };
  if (s === "healthy" && this.stat !== Stat.Dead) return { state: "health0", value: 100 };
  return baseHealthHud.call(this);
};
const ALERTS: Record<string, [string, string, string]> = {
  not_enough_oxy: ["not_enough_oxy", "Choking (No O2)", "You're not getting enough oxygen. Find some good air before you pass out!"],
  not_enough_tox: ["not_enough_tox", "Choking (No Plasma)", "You're not getting enough plasma. Find some good air before you pass out!"],
  not_enough_co2: ["not_enough_co2", "Choking (No CO2)", "You're not getting enough carbon dioxide. Find some good air before you pass out!"],
  too_much_oxy: ["too_much_oxy", "Choking (O2)", "There's too much oxygen in the air, and you're breathing it in!"],
  too_much_co2: ["too_much_co2", "Choking (CO2)", "There's too much carbon dioxide in the air, and you're breathing it in!"],
  too_much_tox: ["too_much_tox", "Choking (Plasma)", "There's highly flammable, toxic plasma in the air and you're breathing it in. Find some fresh air."],
  fat: ["fat", "Fat", "You ate too much food, lardass. Run around the station and lose some weight."],
  starving: ["starving", "Starving", "You're severely malnourished. The hunger pains make moving around a chore."],
  weightless: ["weightless", "Weightless", "Gravity has ceased affecting you, and you're floating around aimlessly."],
  fire: ["fire", "On Fire", "You're on fire. Stop, drop and roll to put the fire out, or move to a vacuum area."],
  hot3: ["hot3", "Too Hot", "You're flaming hot! Get somewhere cooler and take off any insulating clothing like a fire suit."],
  hot2: ["hot2", "Too Hot", "You're flaming hot! Get somewhere cooler and take off any insulating clothing like a fire suit."],
  hot1: ["hot1", "Too Hot", "You're flaming hot! Get somewhere cooler and take off any insulating clothing like a fire suit."],
  cold3: ["cold3", "Too Cold", "You're freezing cold! Get somewhere warmer and take off any insulating clothing like a space suit."],
  highpressure2: ["highpressure2", "High Pressure", "The air around you is hazardously thick. A fire suit would protect you."],
  lowpressure2: ["lowpressure2", "Low Pressure", "The air around you is hazardously thin. A space suit would protect you."],
  newlaw: ["newlaw", "Law Update", "Laws have potentially been uploaded to or removed from this unit. Please be aware of any changes so as to remain in compliance with the most up-to-date laws."],
  locked: ["locked", "Locked Down", "Unit has been remotely locked down. Usage of a Robotics Control Console like the one in the Research Director's office by your AI master or any qualified human may resolve this matter."],
  hacked: ["hacked", "Hacked", "Hazardous non-standard equipment detected. Please ensure any usage of this equipment is in line with unit's laws, if any."],
  emptycell: ["emptycell", "Out of Power", "Unit's power cell has no charge remaining. No modules available until power cell is recharged."],
};
function throwFakeAlert(m: Living, category: string, alert: string) {
  const a = ALERTS[alert];
  if (!a) return;
  stateOf(m).alerts.set(category, { state: a[0], name: a[1], desc: a[2] });
  m.updateHud();
}
function clearFakeAlert(m: Living, category: string) {
  if (stateOf(m).alerts.delete(category)) m.updateHud();
}
world.events.on("humanAlerts", (h: Human, out: { id: string; icon: string; state: string; name: string; desc: string }[]) => {
  const s = states.get(h);
  if (!s?.alerts.size) return;
  for (const [id, a] of s.alerts) {
    const i = out.findIndex((x) => x.id === id);
    const fake = { id, icon: "icons/mob/screen_alert", ...a };
    if (i >= 0) out[i] = fake;
    else out.push(fake);
  }
});

// ---- the victim-only effects ----
export class HalEffect extends Effect {
  override type = "/obj/effect/hallucination";
  victim: Mob | null = null;
  visibleTo(m: Mob) {
    return m === this.victim || m instanceof Observer;
  }
  singularityPull() {}
  /** Hallucinations go wherever they like, walls or not */
  override stepTowards(t: Atom): boolean {
    const next = this.getTurf()?.getStep(dirTo(this.x, this.y, t.x, t.y));
    if (!next) return false;
    this.dir = dirTo(this.x, this.y, t.x, t.y);
    this.glideMs = 100;
    this.setLoc(next, true);
    return true;
  }
}
function spawnHal(at: Atom | null | undefined, victim: Mob, icon: string, state: string, opts: { name?: string; px?: number; py?: number; layer?: number; color?: string } = {}) {
  const t = at?.getTurf();
  if (!t) return null;
  const h = world.spawn<HalEffect>("/obj/effect/hallucination", t);
  h.victim = victim;
  h.icon = icon;
  h.iconState = state;
  if (opts.name) h.name = opts.name;
  if (opts.px !== undefined) h.pixelX = opts.px;
  if (opts.py !== undefined) h.pixelY = opts.py;
  if (opts.layer !== undefined) h.layer = opts.layer;
  if (opts.color) h.color = opts.color;
  h.changed();
  return h;
}

/** Fake bolts: you can't walk through a door you think is bolted */
class FakeDoorLock extends HalEffect {
  override type = "/obj/effect/hallucination/fake_door_lock";
  airlock: Atom | null = null;
  override canPass(mover: Movable) {
    return !(mover === this.victim && this.airlock?.density);
  }
}
/** Lava, chasms and flux anomalies only you can see */
class DangerHal extends HalEffect {
  override type = "/obj/effect/hallucination/danger";
  kind: "lava" | "chasm" | "anomaly" = "lava";
  override crossed(thing: Movable) {
    if (thing !== this.victim || !(thing instanceof Living)) return;
    if (this.kind === "lava") {
      thing.adjustStaminaLoss(20);
      void halFire(thing);
    } else if (this.kind === "chasm") {
      thing.toChat("<span class='userdanger'>You fall into the chasm!</span>");
      thing.paralyze(40);
      this.addTimer(() => thing.toChat("<span class='notice'>It's surprisingly shallow.</span>"), 15);
      this.addTimer(() => this.qdel(), 30);
    } else void halShock(thing);
  }
  process() {
    if (this.kind === "anomaly" && prob(70)) {
      const n = this.getTurf()?.getStep(pick(ALLDIRS));
      if (n && !n.density) {
        this.glideMs = 200;
        this.setLoc(n, true);
        for (const c of n.contents) if (c === this.victim) this.crossed(c as Movable);
      }
    }
    return undefined;
  }
}

// ---- the hallucinations ----
type HalFn = (t: Living) => unknown;

/** chat: someone nearby says something, or the radio crackles */
export async function halChat(t: Living, forceRadio = false, specific?: string) {
  const name = firstName(t);
  const speak = [halLine("suspicion"), halLine("conversation"), `${halLine("greetings")}${name}!`, halLine("getout"), halLine("weird"), halLine("didyouhearthat"), halLine("doubt"), halLine("aggressive"), `${halLine("help")}!!`, halLine("escape"), `I'm infected, ${halLine("infection_advice")}!`];
  const radio = [`${halLine("people")} is ${halLine("accusations")}!`, "Help!", `${halLine("threat")} in ${halLine("location")}${prob(50) ? "!" : "!!"}`, pick([`Where's ${name}?`, `Set ${name} to arrest!`]), `${pick(["C", "Ai, c", "Someone c", "Rec"])}all the shuttle!`, `AI ${pick(["rogue", "is dead"])}!!`];
  let person: Mob | null = null;
  for (const m of world.mobsInView(t, 7)) {
    if (m === t || !(m instanceof Carbon)) continue;
    if (!person || dist(t, m) < dist(t, person)) person = m;
  }
  const isRadio = !person || forceRadio;
  if (isRadio) {
    const humans = [...world.mobs].filter((m) => m instanceof Human && alive(m));
    if (!humans.length) return;
    person = pick(humans);
  }
  // As in the original, the lines are swapped: a nearby speaker gets the radio lines and the radio the spoken ones
  // A specific message (a hypnotic phrase) is markup already, and isn't capitalized
  let chosen = specific ?? pick(isRadio ? speak : radio);
  if (specific === undefined) chosen = chosen.charAt(0).toUpperCase() + chosen.slice(1);
  chosen = chosen.replace(/%TARGETNAME%/g, name);
  const words = specific === undefined ? e(chosen) : chosen;
  const who = person!;
  // The speech bubble without runechat, the line over them with it (the radio too)
  if (!isRadio && t.client?.prefs.chatOnMap === false) flickSpeechBubble(who, "default0", [t]);
  if (t.client && t.client.prefs.chatOnMap !== false) createChatMessage(t, who, () => chosen.replace(/<[^>]*>/g, ""), who.speechSpan ? [who.speechSpan] : []);
  if (isRadio) t.hearMessage(`<span class='radio'><span class='name'>[Common] ${e(who.realName || who.name)}</span> <span class='message'>says, "${words}"</span></span>`, ChatType.Radio, null);
  else t.hearMessage(`<span class='game say'><span class='name'>${e(who.name)}</span> <span class='message'>says, "${words}"</span></span>`, ChatType.Say, who);
}

/** message: a feeling, an itch, someone stashing contraband */
function halMessage(t: Living) {
  let other: Human | null = null;
  let close = false;
  const pool: Human[] = [];
  for (const m of world.mobsInView(t, 7)) {
    if (m === t || !(m instanceof Human)) continue;
    if (dist(m, t) <= 1) {
      other = m;
      close = true;
      break;
    }
    pool.push(m);
  }
  if (!other && pool.length) other = pick(pool);
  const msgs: string[] = [];
  if (other) {
    if (close) for (let i = 0; i < 5; i++) msgs.push("<span class='warning'>You feel a tiny prick!</span>");
    const bag = other.slots.back;
    if (bag?.isType("/obj/item/storage")) {
      const what = pick(["revolver", "energy sword", "cryptographic sequencer", "power sink", "energy bow", "hybrid taser", "stun baton", "flash", "syringe gun", "circular saw", "tank transfer valve", "ritual dagger", "clockwork slab", "spellbook", "pulse rifle", "captain's spare ID", "hand teleporter", "hypospray", "antique laser gun", "X-01 MultiPhase Energy Gun", "station's blueprints"]);
      for (let i = 0; i < 5; i++) msgs.push(`<span class='notice'>${e(other.name)} puts the ${what} into ${e(bag.name)}.</span>`);
    }
    msgs.push(`<b>${e(other.name)}</b> ${pick(["sneezes", "coughs"])}.`);
  }
  msgs.push("<span class='notice'>You hear something squeezing through the ducts...</span>", `<span class='notice'>Your ${pick(["arm", "leg", "back", "head"])} itches.</span>`, `<span class='warning'>You feel ${pick(["hot", "cold", "dry", "wet", "woozy", "faint"])}.</span>`, "<span class='warning'>Your stomach rumbles.</span>", "<span class='warning'>Your head hurts.</span>", "<span class='warning'>You hear a faint buzz in your head.</span>", `<b>${e(t.name)}</b> sneezes.`);
  if (prob(10)) msgs.push("<span class='warning'>Behind you.</span>", "<span class='warning'>You hear a faint laughter.</span>", "<span class='warning'>You see something move.</span>", "<span class='warning'>You hear skittering on the ceiling.</span>", "<span class='warning'>You see an inhumanly tall silhouette moving in the distance.</span>");
  if (prob(10)) msgs.push(e(halLine("advice")));
  t.toChat(pick(msgs));
}

/** sounds: an airlock, an explosion, a mech stomping about */
export async function halSounds(t: Living, type?: string) {
  let src = randomFarTurf(t);
  const kind = type ?? pick(["airlock", "airlock pry", "console", "explosion", "far explosion", "mech", "glass", "alarm", "beepsky", "mech", "wall decon", "door hack"]);
  const play = (f: string, v: number, vary = true) => playSoundLocal(t, src, f, v, vary);
  switch (kind) {
    case "airlock": play("sound/machines/airlock.ogg", 30); break;
    case "airlock pry":
      play("sound/machines/airlock_alien_prying.ogg", 100);
      await sleep(50);
      play("sound/machines/airlockforced.ogg", 30);
      break;
    case "console": play("sound/machines/terminal_prompt.ogg", 25); break;
    case "explosion": play(prob(50) ? "sound/effects/explosion1.ogg" : "sound/effects/explosion2.ogg", 50); break;
    case "far explosion": play("sound/effects/explosionfar.ogg", 50); break;
    case "glass": play(pick(["sound/effects/glassbr1.ogg", "sound/effects/glassbr2.ogg", "sound/effects/glassbr3.ogg"]), 50); break;
    case "alarm": play("sound/machines/alarm.ogg", 100, false); break;
    case "beepsky": play("sound/voice/beepsky/freeze.ogg", 35, false); break;
    case "mech": {
      let dir = pick(CARDINALS);
      for (let i = 0, n = rand(4, 9); i < n; i++) {
        if (prob(75)) {
          play("sound/mecha/mechstep.ogg", 40);
          src = src?.getStep(dir) ?? src;
        } else {
          play("sound/mecha/mechturn.ogg", 40);
          dir = pick(CARDINALS);
        }
        await sleep(10);
      }
      break;
    }
    case "wall decon":
      play("sound/items/welder.ogg", 50);
      await sleep(105);
      play("sound/items/welder2.ogg", 50);
      await sleep(15);
      play("sound/items/ratchet.ogg", 50);
      break;
    case "door hack":
      play("sound/items/screwdriver.ogg", 50);
      await sleep(rand(40, 80));
      play("sound/machines/airlockforced.ogg", 30);
      break;
  }
}

/** weird_sounds: a phone ringing, laughter, the tesla getting closer */
export async function halWeirdSounds(t: Living, type?: string) {
  const src = randomFarTurf(t);
  const kind = type ?? pick(["phone", "hallelujah", "highlander", "laughter", "hyperspace", "game over", "creepy", "tesla"]);
  const play = (s: Atom | null, f: string, v: number, vary = false) => playSoundLocal(t, s, f, v, vary);
  switch (kind) {
    case "phone":
      for (let i = 0; i < 4; i++) {
        play(src, "sound/weapons/ring.ogg", 15);
        if (i < 3) await sleep(25);
      }
      break;
    case "hyperspace": play(null, "sound/effects/hyperspace_begin.ogg", 50); break;
    case "hallelujah": play(src, "sound/effects/pray_chaplain.ogg", 50); break;
    case "highlander": play(null, "sound/misc/highlander.ogg", 50); break;
    case "game over": play(src, "sound/misc/compiler-failure.ogg", 50); break;
    case "laughter": play(src, prob(50) ? "sound/voice/human/womanlaugh.ogg" : pick(["sound/voice/human/manlaugh1.ogg", "sound/voice/human/manlaugh2.ogg"]), 50, true); break;
    case "creepy": play(src, pick(["sound/effects/ghost.ogg", "sound/effects/ghost2.ogg", "sound/effects/heart_beat.ogg", "sound/effects/screech.ogg", "sound/hallucinations/behind_you1.ogg", "sound/hallucinations/behind_you2.ogg", "sound/hallucinations/far_noise.ogg", "sound/hallucinations/growl1.ogg", "sound/hallucinations/growl2.ogg", "sound/hallucinations/growl3.ogg", "sound/hallucinations/im_here1.ogg", "sound/hallucinations/im_here2.ogg", "sound/hallucinations/i_see_you1.ogg", "sound/hallucinations/i_see_you2.ogg", "sound/hallucinations/look_up1.ogg", "sound/hallucinations/look_up2.ogg", "sound/hallucinations/over_here1.ogg", "sound/hallucinations/over_here2.ogg", "sound/hallucinations/over_here3.ogg", "sound/hallucinations/turn_around1.ogg", "sound/hallucinations/turn_around2.ogg", "sound/hallucinations/veryfar_noise.ogg", "sound/hallucinations/wail.ogg"]), 50, true); break;
    case "tesla":
      play(src, "sound/magic/lightningbolt.ogg", 35, true);
      await sleep(30);
      play(src, "sound/magic/lightningbolt.ogg", 65, true);
      await sleep(30);
      play(src, "sound/magic/lightningbolt.ogg", 100, true);
      break;
  }
}

/** battle: a fight just out of sight */
async function halBattle(t: Living, type?: string) {
  const src = randomFarTurf(t);
  const kind = type ?? pick(["laser", "disabler", "esword", "gun", "stunprod", "harmbaton", "bomb"]);
  const play = (f: string, v: number, vary = true) => playSoundLocal(t, src, f, v, vary);
  const later = (f: string, v: number) => setTimeout(() => play(f, v), rand(5, 10) * 100);
  const shots = async (fire: string, hit: string, miss: string, n: [number, number], downAt: number, downChance: number, hitChance = 50) => {
    let hits = 0;
    for (let i = 0, k = rand(...n); i < k; i++) {
      play(fire, 25);
      if (prob(hitChance)) {
        later(hit, 25);
        hits++;
      } else later(miss, 25);
      await sleep(rand(4, 10));
      if (hits >= downAt && prob(downChance)) {
        play("bodyfall", 25);
        break;
      }
    }
  };
  switch (kind) {
    case "laser": await shots("sound/weapons/laser.ogg", "sound/weapons/sear.ogg", "sound/weapons/effects/searwall.ogg", [5, 10], 4, 70); break;
    case "disabler": await shots("sound/weapons/taser2.ogg", "sound/weapons/tap.ogg", "sound/weapons/effects/searwall.ogg", [5, 10], 3, 70); break;
    case "gun": await shots("sound/weapons/gunshot.ogg", "sound/weapons/pierce.ogg", "ricochet", [3, 6], 2, 80, 60); break;
    case "esword":
      play("sound/weapons/saberon.ogg", 15);
      for (let i = 1, n = rand(4, 8); i <= n; i++) {
        play("sound/weapons/blade1.ogg", 50);
        if (i === 4) play("bodyfall", 25);
        await sleep(rand(8, 14));
      }
      play("sound/weapons/saberoff.ogg", 15);
      break;
    case "stunprod":
      play("sound/weapons/egloves.ogg", 40);
      play("bodyfall", 25);
      await sleep(20);
      play("sound/weapons/cablecuff.ogg", 15);
      break;
    case "harmbaton":
      play("sound/weapons/egloves.ogg", 40);
      play("bodyfall", 25);
      await sleep(20);
      for (let i = 0, n = rand(5, 12); i < n; i++) {
        play("swing_hit", 50);
        await sleep(rand(8, 12));
      }
      break;
    case "bomb":
      for (let i = 0, n = rand(3, 11); i < n; i++) {
        play("sound/items/timer.ogg", 25, false);
        await sleep(15);
      }
      break;
  }
}

/** dangerflash: lava, a chasm or an anomaly somewhere on the floor */
function halDangerflash(t: Living, type?: string) {
  const s = stateOf(t);
  if (s.halimage) return;
  const points = floorsInView(t);
  if (!points.length) return;
  const kind = (type ?? pick(["lava", "chasm", "anomaly"])) as DangerHal["kind"];
  const at = pick(points);
  const d = world.spawn<DangerHal>("/obj/effect/hallucination/danger", at);
  d.victim = t;
  d.kind = kind;
  d.name = kind === "anomaly" ? "flux wave anomaly" : kind;
  if (kind === "lava") Object.assign(d, { icon: "icons/turf/floors/lava", iconState: "smooth", layer: 2.01 });
  else if (kind === "chasm") Object.assign(d, { icon: "icons/turf/floors/Chasms", iconState: "smooth", layer: 2.01 });
  else {
    Object.assign(d, { icon: "icons/effects/effects", iconState: "electricity2", layer: 3.01 });
    import("../controllers/subsystems").then((m) => m.SSobj.processing.add(d));
  }
  d.changed();
  s.halimage = true;
  d.addTimer(() => {
    s.halimage = false;
    d.qdel();
  }, rand(200, 450));
}

/** hudscrew: the health doll says you're dying, or dead, or fine */
async function halHudscrew(t: Living, kind?: HalState["screwyhud"]) {
  setScrewyhud(t, kind || pick(["crit", "dead", "healthy"] as const));
  await sleep(rand(100, 250));
  setScrewyhud(t, "");
}

/** fake_alert: an alert that isn't true */
async function halFakeAlert(t: Living, specific?: string, duration = 150) {
  let kind = specific ?? pick(["not_enough_oxy", "not_enough_tox", "not_enough_co2", "too_much_oxy", "too_much_co2", "too_much_tox", "newlaw", "nutrition", "charge", "gravity", "fire", "locked", "hacked", "temphot", "tempcold", "pressure"]);
  let alert = kind;
  if (kind === "nutrition") alert = prob(50) ? "fat" : "starving";
  else if (kind === "gravity") alert = "weightless";
  else if (kind === "temphot") [kind, alert] = ["temp", "hot3"];
  else if (kind === "tempcold") [kind, alert] = ["temp", "cold3"];
  else if (kind === "pressure") alert = prob(50) ? "highpressure2" : "lowpressure2";
  else if (kind === "charge") alert = "emptycell";
  throwFakeAlert(t, kind, alert);
  await sleep(duration);
  clearFakeAlert(t, kind);
}

/** stationmessage: an announcement nobody else heard */
export async function halStationMessage(t: Living, msg?: string) {
  const kind = msg ?? pick(["ratvar", "shuttle dock", "blob alert", "malf ai", "meteors", "supermatter"]);
  const announce = (title: string, text: string, sound: string) => {
    t.toChat(`<h1 class='alert'>${title}</h1>`);
    t.toChat(`<br><br><span class='alert'>${text}</span><br><br>`);
    playSoundLocal(t, null, sound, 100);
  };
  switch (kind) {
    case "blob alert": announce("Biohazard Alert", "Confirmed outbreak of level 5 biohazard aboard the station. All personnel must contain the outbreak.", "sound/ai/outbreak5.ogg"); break;
    case "ratvar":
      playSoundLocal(t, t, "sound/machines/clockcult/ark_deathrattle.ogg", 50);
      playSoundLocal(t, t, "sound/effects/clockcult_gateway_disrupted.ogg", 50);
      await sleep(27);
      playSoundLocal(t, t, "sound/effects/explosion_distant.ogg", 50);
      break;
    case "shuttle dock": announce("Priority Announcement", "The Emergency Shuttle has docked with the station. You have 3 minutes to board the Emergency Shuttle.", "sound/ai/shuttledock.ogg"); break;
    case "malf ai": announce("Anomaly Alert", "Hostile runtimes detected in all station systems, please deactivate your AI to prevent possible damage to its morality core.", "sound/ai/aimalf.ogg"); break;
    case "meteors": announce("Meteor Alert", "Meteors have been detected on collision course with the station.", "sound/ai/meteors.ogg"); break;
    case "supermatter":
      playSoundLocal(t, null, "sound/magic/charge.ogg", 100);
      t.toChat("<span class='boldannounce'>You feel reality distort for a moment...</span>");
      break;
  }
}

/** fake_flood: plasma pouring out of the nearest vent */
async function halFakeFlood(t: Living) {
  const vent = [...world.turfsInRange(t.getTurf()!, 7)].flatMap((x) => x.contents).find((c) => c.isType("/obj/machinery/atmospherics/components/unary/vent_pump") && !(c as Atom & { welded?: boolean }).welded);
  const center = vent?.getTurf();
  if (!center) return;
  const imgs: ViewerImage[] = [];
  const turfs = new Set<Turf>([center]);
  let alpha = 50;
  const img = (x: Turf) => imgs.push(addImage(t, { on: x, overlay: { icon: "icons/effects/atmospherics", state: "plasma", layer: 50, alpha } }));
  img(center);
  for (let radius = 1; radius <= 10; radius++) {
    await sleep(20);
    if (t.destroyed) break;
    // Expand(): thicker, and one tile further
    alpha = Math.min(alpha + 50, 255);
    for (const i of imgs) {
      i.overlay!.alpha = Math.min((i.overlay!.alpha ?? 50) + 50, 255);
      i.on.changed();
    }
    for (const ft of [...turfs]) for (const d of CARDINALS) {
      const n = ft.getStep(d);
      if (!n || turfs.has(n) || !atmosCanPass(ft, n)) continue;
      turfs.add(n);
      img(n);
    }
    if (turfs.has(t.getTurf()!) && !(t as Human).internal) void halFakeAlert(t, "too_much_tox");
  }
  for (const i of imgs) removeImage(t, i);
}

/** stray_bullet: a shot from just off screen, straight at you */
const HAL_PROJECTILES: { name: string; state: string; color?: string; fire: string; hit?: string; wall?: string; impact?: string; impactWall?: string; brute?: boolean; effect(t: Living): void }[] = [
  { name: "bullet", state: "bullet", fire: "gunshot", hit: "sound/weapons/pierce.ogg", wall: "ricochet", impact: "impact_bullet", impactWall: "impact_bullet", brute: true, effect: (t) => t.adjustStaminaLoss(60) },
  { name: "laser", state: "laser", fire: "sound/weapons/laser.ogg", hit: "sound/weapons/sear.ogg", wall: "sound/weapons/effects/searwall.ogg", impact: "impact_laser", impactWall: "impact_laser_wall", effect: (t) => { t.adjustStaminaLoss(20); t.eyeBlurry = Math.max(t.eyeBlurry, 2); } },
  { name: "electrode", state: "spark", color: "#FFFF00", fire: "sound/weapons/taser.ogg", hit: "sound/weapons/taserhit.ogg", effect: (t) => { t.paralyze(100); t.stuttering += 20; t.jitteriness = Math.max(t.jitteriness, 20); } },
  { name: "disabler beam", state: "omnilaser", fire: "sound/weapons/taser2.ogg", hit: "sound/weapons/tap.ogg", wall: "sound/weapons/effects/searwall.ogg", impact: "impact_laser_blue", effect: (t) => t.adjustStaminaLoss(25) },
  { name: "bolt", state: "cbbolt", fire: "sound/weapons/genhit.ogg", effect: (t) => { t.paralyze(100); t.stuttering += 5; t.adjustStaminaLoss(8); } },
  { name: "bolt of change", state: "ice_1", fire: "sound/magic/staff_change.ogg", effect: (t) => void halSelfDelusion(t, undefined, 300, false) },
  { name: "bolt of death", state: "pulse1_bl", fire: "sound/magic/wandodeath.ogg", effect: (t) => void halDeath(t) },
];
async function halStrayBullet(t: Living) {
  const here = t.getTurf();
  if (!here) return;
  const starts = [...world.turfsInRange(here, 8)].filter((x) => dist(x, here) === 8 && !x.density && x instanceof OpenTurf);
  if (!starts.length) return;
  const start = pick(starts);
  const p = pick(HAL_PROJECTILES);
  playSoundLocal(t, start, p.fire, 60, true);
  const bolt = spawnHal(start, t, "icons/obj/projectiles", p.state, { name: p.name, layer: 4.1, color: p.color });
  if (!bolt) return;
  const flashAt = async (on: Atom, state: string, ds: number) => {
    const img = addImage(t, { on, overlay: { icon: "icons/effects/blood", state, layer: 4.2, px: rand(-4, 4), py: rand(-4, 4) } });
    await sleep(ds);
    removeImage(t, img);
  };
  try {
    for (let i = 0; i < 20 && !bolt.destroyed; i++) {
      const cur = bolt.getTurf()!;
      if (cur === t.getTurf()) {
        // Hit
        if (p.hit) playSoundLocal(t, t, p.hit, 100, true);
        t.toChat(`<span class='userdanger'>${e(t.name)} is hit by a ${e(p.name)} in the chest!</span>`);
        p.effect(t);
        if (p.brute) void flashAt(t, `splatter${pick(CARDINALS.includes(bolt.dir) ? [3, 4, 5] : [1, 2, 6])}`, 5);
        else if (p.impact) void flashAt(t, p.impact, 4);
        return;
      }
      const next = cur.getStep(dirTo(cur.x, cur.y, t.x, t.y));
      if (!next || next.density || next.contents.some((c) => c.density && !(c as Mob).isMob?.())) {
        if (p.wall) playSoundLocal(t, cur, p.wall, 40, true);
        if (p.impactWall && next) void flashAt(next, p.impactWall, 5);
        return;
      }
      bolt.dir = dirTo(cur.x, cur.y, t.x, t.y);
      bolt.glideMs = 50;
      bolt.setLoc(next, true);
      await sleep(0.5);
    }
  } finally {
    bolt.qdel();
  }
}

/** bolts: every door you can see bolts down. Or seems to */
async function halBolts(t: Living, doorNumber = rand(0, 4)) {
  const locks: FakeDoorLock[] = [];
  let count = 0;
  for (const a of [...world.turfsInRange(t.getTurf()!, 7)].flatMap((x) => x.contents)) {
    if (!a.isType("/obj/machinery/door/airlock")) continue;
    if (count > doorNumber && doorNumber > 0) break;
    if (!a.density) continue;
    count++;
    const lock = world.spawn<FakeDoorLock>("/obj/effect/hallucination/fake_door_lock", a.getTurf());
    lock.victim = t;
    lock.airlock = a;
    lock.layer = a.layer + 1;
    const of = (a as Atom & { overlaysFile?: string }).overlaysFile ?? "icons/obj/doors/airlocks/station/overlays";
    (lock as FakeDoorLock & { img?: ViewerImage }).img = addImage(t, { on: a, overlay: { icon: of, state: "lights_bolts", layer: 0.2 } });
    playSoundLocal(t, a, "sound/machines/boltsdown.ogg", 30);
    locks.push(lock);
    await sleep(rand(4, 12));
  }
  await sleep(100);
  for (const lock of locks) {
    removeImage(t, (lock as FakeDoorLock & { img?: ViewerImage }).img);
    if (lock.airlock) playSoundLocal(t, lock.airlock, "sound/machines/boltsup.ogg", 30);
    lock.qdel();
    await sleep(rand(4, 12));
  }
}

/** items_other: someone nearby pulls out a weapon */
const OTHER_ITEMS: Record<string, [string, string, string | null, number?]> = {
  esword: ["icons/mob/inhands/weapons/swords", "swordred", "sound/weapons/saberon.ogg", 35],
  dual_esword: ["icons/mob/inhands/weapons/swords", "dualsaberred1", "sound/weapons/saberon.ogg", 35],
  taser: ["icons/mob/inhands/weapons/guns", "advtaserstun4", null],
  ebow: ["icons/mob/inhands/weapons/guns", "crossbow", null],
  baton: ["icons/mob/inhands/equipment/security", "baton", "sparks", 75],
  clockspear: ["icons/mob/inhands/antag/clockwork", "ratvarian_spear", null],
  ttv: ["icons/mob/inhands/weapons/bombs", "ttv", null],
  flash: ["icons/mob/inhands/equipment/security", "flashtool", null],
  armblade: ["icons/mob/inhands/antag/changeling", "arm_blade", "sound/effects/blobattack.ogg", 30],
};
async function halItemsOther(t: Living, itemType?: string) {
  const item = itemType ?? pick(Object.keys(OTHER_ITEMS));
  const pool = world.mobsInView(t, 7).filter((m): m is Human => m instanceof Human && m !== t);
  if (!pool.length) return;
  const h = pick(pool);
  const side = !h.held[0] ? "left" : !h.held[1] ? "right" : null;
  if (!side) return;
  const [file, state, sound, vol] = OTHER_ITEMS[item];
  if (sound) playSoundLocal(t, h, sound, vol ?? 35, true);
  const img = addImage(t, { on: h, overlay: { icon: `${file}_${side}hand`, state, layer: 30 } });
  await sleep(rand(150, 250));
  if (item === "esword" || item === "dual_esword") playSoundLocal(t, h, "sound/weapons/saberoff.ogg", 35, true);
  if (item === "armblade") playSoundLocal(t, h, "sound/effects/blobattack.ogg", 30, true);
  removeImage(t, img);
}

/** delusion: everyone else turns into something */
const DELUSIONS: Record<string, [string, string, string]> = {
  nothing: ["icons/effects/effects", "nothing", "..."],
  monkey: ["icons/mob/monkey", "monkey1", "Monkey"],
  carp: ["icons/mob/carp", "carp", "Space Carp"],
  corgi: ["icons/mob/pets", "corgi", "Corgi"],
  skeleton: ["icons/mob/human", "skeleton", "Skeleton"],
  zombie: ["icons/mob/human", "zombie", "Zombie"],
  demon: ["icons/mob/mob", "daemon", "Demon"],
};
export async function halDelusion(t: Living, forceKind?: string, duration = 300, skipNearby = true, custom?: { icon: string; state: string; name: string }) {
  const kind = forceKind ?? pick(Object.keys(DELUSIONS));
  const nearby = skipNearby ? new Set(world.mobsInView(t, 7)) : new Set<Mob>();
  const imgs: ViewerImage[] = [];
  for (const h of world.mobs) {
    if (!(h instanceof Human) || h === t || !alive(h) || nearby.has(h)) continue;
    const [icon, state, base] = kind === "custom" && custom ? [custom.icon, custom.state, custom.name] : DELUSIONS[kind] ?? DELUSIONS.monkey;
    const name = kind === "monkey" ? `${base} (${rand(1, 999)})` : base;
    imgs.push(addImage(t, { on: h, override: { icon, state, name } }));
  }
  if (duration) {
    await sleep(duration);
    for (const i of imgs) removeImage(t, i);
  }
  return imgs;
}

/** self_delusion: you're a monkey now. Or a corgi, or a cyborg */
export async function halSelfDelusion(t: Living, forceKind?: string, duration = 300, wabbajack = true, custom?: { icon: string; state: string }) {
  const kind = forceKind ?? pick(["monkey", "corgi", "carp", "skeleton", "demon", "zombie", "robot"]);
  const table: Record<string, [string, string]> = { monkey: ["icons/mob/monkey", "monkey1"], carp: ["icons/mob/animal", "carp"], corgi: ["icons/mob/pets", "corgi"], skeleton: ["icons/mob/human", "skeleton"], zombie: ["icons/mob/human", "zombie"], demon: ["icons/mob/mob", "daemon"], robot: ["icons/mob/robots", "robot"] };
  const [icon, state] = kind === "custom" && custom ? [custom.icon, custom.state] : table[kind] ?? table.monkey;
  if (kind === "robot") playSoundLocal(t, t, "sound/voice/liveagain.ogg", 75, true);
  if (wabbajack) {
    t.toChat("<span class='italics'>...wabbajack...wabbajack...</span>");
    playSoundLocal(t, t, "sound/magic/staff_change.ogg", 50, true);
  }
  const img = addImage(t, { on: t, override: { icon, state } });
  await sleep(duration);
  removeImage(t, img);
}

/** items: something dangerous in your hand or pocket */
async function halItems(t: Living) {
  const s = stateOf(t);
  if (s.halitem || !(t instanceof Human)) return;
  const free: string[] = [];
  if (!t.held[0]) free.push("l_hand");
  if (!t.held[1]) free.push("r_hand");
  if (!t.slots.belt) free.push("belt");
  if (!t.slots.l_store) free.push("l_store");
  if (!t.slots.r_store) free.push("r_store");
  if (!free.length) return;
  const [icon, state, name] = pick([
    ["icons/obj/guns/projectile", "revolver", "Revolver"],
    ["icons/obj/grenade", prob(25) ? "plasticx40" : "plastic-explosive0", "C4"],
    ["icons/obj/transforming_energy", "sword0", "Energy Sword"],
    ["icons/obj/items_and_weapons", "stunbaton", "Stun Baton"],
    ["icons/obj/card", "emag", "Cryptographic Sequencer"],
    ["icons/obj/grenade", "flashbang1", "Flashbang"],
  ]);
  s.halitem = true;
  fakeHudItems.set(t, { slot: pick(free), icon, state, name });
  t.updateHud();
  await sleep(rand(150, 350));
  fakeHudItems.delete(t);
  s.halitem = false;
  t.updateHud();
}
const fakeHudItems = new WeakMap<Mob, { slot: string; icon: string; state: string; name: string }>();
/** The HUD shows the fake item in its slot */
world.events.on("humanHudSlots", (h: Human, slots: { slot: string; item?: { id: number; name: string; icon: string; state: string } }[]) => {
  const f = fakeHudItems.get(h);
  const s = f && slots.find((x) => x.slot === f.slot);
  if (f && s && !s.item) s.item = { id: -1, name: f.name, icon: f.icon, state: f.state };
});

/** husks: a body on the floor, there and gone */
async function halHusks(t: Living) {
  const s = stateOf(t);
  if (s.halbody) return;
  const points = floorsInView(t);
  if (!points.length) return;
  const at = pick(points);
  const r = rand(1, 4);
  const overlay: Overlay = r === 4 ? { icon: "icons/mob/alien", state: "alienother", layer: 2.5 } : { icon: "icons/mob/human", state: "husk", layer: 2.5 };
  s.halbody = true;
  const img = addImage(t, { on: at, overlay });
  await sleep(rand(30, 50));
  removeImage(t, img);
  s.halbody = false;
}

/** fire: you're burning! Stop, drop and roll */
async function halFire(t: Living) {
  t.fireStacks = Math.max(t.fireStacks, 0.1);
  const img = addImage(t, { on: t, overlay: { icon: "icons/mob/OnFire", state: "Standing", layer: 30 } });
  t.toChat("<span class='userdanger'>You're set on fire!</span>");
  throwFakeAlert(t, "fire", "fire");
  let stage = 0;
  const updateTemp = () => {
    if (stage <= 0) clearFakeAlert(t, "temp");
    else throwFakeAlert(t, "temp", `hot${Math.min(stage, 3)}`);
  };
  const clear = async () => {
    clearFakeAlert(t, "fire");
    removeImage(t, img);
    while (stage > 0) {
      stage--;
      updateTemp();
      await sleep(30);
    }
  };
  await sleep(20);
  for (let i = 0; i < 3; i++) {
    if (t.fireStacks <= 0) return clear();
    stage++;
    updateTemp();
    await sleep(30);
  }
  for (let i = 0, n = rand(5, 10); i < n; i++) {
    if (t.fireStacks <= 0) return clear();
    t.adjustStaminaLoss(15);
    await sleep(20);
  }
  return clear();
}

/** shock: a jolt that isn't there */
async function halShock(t: Living) {
  const black = addImage(t, { on: t, overlay: { icon: "icons/mob/human", state: "electrocuted_base", layer: 30 } });
  const dark = addImage(t, { on: t, override: { color: "#000000" } });
  t.toChat("<span class='userdanger'>You feel a powerful shock course through your body!</span>");
  playSoundLocal(t, t, "sparks", 100, true);
  t.adjustStaminaLoss(50);
  t.stun(40);
  t.jitteriness += 1000;
  setTimeout(() => {
    t.jitteriness = Math.max(t.jitteriness - 990, 10);
    t.paralyze(60);
  }, 2000);
  await sleep(40);
  removeImage(t, black);
  removeImage(t, dark);
}

/** death: you died. Or did you? */
async function halDeath(t: Living) {
  setScrewyhud(t, "dead");
  t.paralyze(300);
  t.silent += 10;
  const area = t.getTurf()?.area?.name ?? "somewhere";
  t.toChat(`<span class='deadsay'><b>${e(t.realName || t.name)}</b> has died at <b>${e(area)}</b>.</span>`);
  if (prob(50)) {
    const ghosts = [...world.players].map((p) => p.mob).filter((m): m is Observer => m instanceof Observer);
    const fake = ghosts.length ? pick(ghosts) : t;
    await sleep(rand(20, 50));
    const line = pick(["rip", "why did i just drop dead?", `hey ${firstName(t)}`, "git gud", "you too?", "is the AI rogue?", `i${prob(50) ? " really" : ""} hate ${pick(["blood cult", "clock cult", "revenants", "this round", "this", "myself", "admins", "you"])}`]);
    t.toChat(`<span class='deadsay'><b>DEAD: ${e(fake.name)}</b> says, "${e(line)}"</span>`);
  }
  await sleep(rand(70, 90));
  setScrewyhud(t, "");
  t.paralyzedUntil = 0;
  t.silent = 0;
}

/** oh_yeah: Bubblegum bursts through the wall */
async function halOhYeah(t: Living) {
  const here = t.getTurf();
  if (!here) return;
  const wall = [...world.turfsInRange(here, 7)].find((x) => x.isType("/turf/closed/wall"));
  if (!wall) return;
  const broken = addImage(t, { on: wall, override: { icon: "icons/turf/floors", state: "plating", opaque: false } });
  const landing = here;
  const runeAt = world.turfAt(landing.x - 1, landing.y - 1, landing.z);
  const rune = runeAt ? addImage(t, { on: runeAt, overlay: { icon: "icons/effects/96x96", state: "landing", layer: 2.1 } }) : null;
  playSoundLocal(t, wall, "sound/effects/meteorimpact.ogg", 150, true);
  const bubblegum = spawnHal(wall, t, "icons/mob/lavaland/96x96megafauna", "bubblegum", { name: "Bubblegum", px: -32, layer: 4.5 });
  try {
    await sleep(10);
    let charged = false;
    for (let i = 0; i < 40 && bubblegum && bubblegum.getTurf() !== landing && alive(t); i++) {
      bubblegum.stepTowards(landing);
      playSoundLocal(t, bubblegum, "sound/effects/meteorimpact.ogg", 150, true);
      shakeCamera(t, 2);
      if (!charged && dist(bubblegum, t) <= 1) {
        charged = true;
        t.paralyze(80);
        t.adjustStaminaLoss(40);
        const away = t.getTurf()?.getStep(dirTo(bubblegum.x, bubblegum.y, t.x, t.y));
        if (away && !away.density) t.step(dirTo(bubblegum.x, bubblegum.y, t.x, t.y));
        shakeCamera(t, 4);
        t.visibleMessage(`<span class='warning'>${e(t.name)} jumps backwards, falling on the ground!</span>`, `<span class='userdanger'>${e(bubblegum.name)} slams into you!</span>`);
      }
      await sleep(2);
    }
    await sleep(30);
  } finally {
    removeImage(t, broken);
    removeImage(t, rune);
    bubblegum?.qdel();
  }
}

/** xeno_attack: an alien hunter leaps out of the vent at you */
async function halXenoAttack(t: Living) {
  const pump = [...world.turfsInRange(t.getTurf()!, 7)].flatMap((x) => x.contents).find((c) => c.isType("/obj/machinery/atmospherics/components/unary/vent_pump") && !(c as Atom & { welded?: boolean }).welded);
  if (!pump) return;
  const xeno = spawnHal(pump, t, "icons/mob/alien", "alienh_pounce", { name: `alien hunter (${rand(1, 1000)})` });
  if (!xeno) return;
  const leap = async (to: Atom) => {
    Object.assign(xeno, { icon: "icons/mob/alienleap", iconState: "alienh_leap", pixelX: -32, pixelY: -32 });
    xeno.changed();
    for (let i = 0; i < 7 && xeno.getTurf() !== to.getTurf() && dist(xeno, to) > 0; i++) {
      xeno.stepTowards(to);
      await sleep(1);
      if (to === t && dist(xeno, t) <= 0) break;
    }
    Object.assign(xeno, { icon: "icons/mob/alien", iconState: "alienh_pounce", pixelX: 0, pixelY: 0 });
    xeno.changed();
    if (to === t && dist(xeno, t) <= 1 && alive(t)) {
      t.paralyze(100);
      t.visibleMessage(`<span class='danger'>${e(t.name)} flails around wildly.</span>`, `<span class='userdanger'>${e(xeno.name)} pounces on you!</span>`);
    }
  };
  try {
    await sleep(10);
    await leap(t);
    await sleep(10);
    await leap(pump);
    await sleep(10);
    t.toChat(`<span class='notice'>${e(xeno.name)} begins climbing into the ventilation system...</span>`);
    await sleep(30);
    t.toChat(`<span class='notice'>${e(xeno.name)} scrambles into the ventilation ducts!</span>`);
  } finally {
    xeno.qdel();
  }
}

/** Every kind, for admins and forced hallucinations */
export const HALLUCINATIONS: Record<string, HalFn> = {
  chat: (t) => halChat(t),
  message: halMessage,
  sounds: (t) => halSounds(t),
  battle: (t) => halBattle(t),
  dangerflash: (t) => halDangerflash(t),
  hudscrew: (t) => halHudscrew(t),
  fake_alert: (t) => halFakeAlert(t),
  weird_sounds: (t) => halWeirdSounds(t),
  stationmessage: (t) => halStationMessage(t),
  fake_flood: halFakeFlood,
  stray_bullet: halStrayBullet,
  bolts: (t) => halBolts(t),
  items_other: (t) => halItemsOther(t),
  husks: halHusks,
  items: halItems,
  fire: halFire,
  self_delusion: (t) => halSelfDelusion(t),
  delusion: (t) => halDelusion(t),
  shock: halShock,
  death: halDeath,
  oh_yeah: halOhYeah,
  xeno_attack: halXenoAttack,
};
/** GLOB.hallucination_list */
const WEIGHTS: [string, number][] = [
  ["chat", 100], ["message", 60], ["sounds", 50], ["battle", 20], ["dangerflash", 15], ["hudscrew", 12], ["fake_alert", 12], ["weird_sounds", 8], ["stationmessage", 7], ["fake_flood", 7],
  ["stray_bullet", 7], ["bolts", 7], ["items_other", 7], ["husks", 7], ["items", 4], ["fire", 3], ["self_delusion", 2], ["delusion", 2], ["shock", 1], ["death", 1], ["oh_yeah", 1],
];
function pickWeighted() {
  let r = Math.random() * WEIGHTS.reduce((a, [, w]) => a + w, 0);
  for (const [k, w] of WEIGHTS) if ((r -= w) < 0) return k;
  return "chat";
}
/** new /datum/hallucination/x(target, forced): start one now. Natural ones come from the hallucination status.
 * When it ends (Destroy()) the target's hallucinations investigate log records it */
export function hallucinate(t: Living, kind?: string, forced = true) {
  const k = kind ?? pickWeighted();
  const fn = HALLUCINATIONS[k];
  if (!fn) return false;
  Promise.resolve(fn(t))
    .catch((err) => warn(`hallucination ${k} failed: ${err instanceof Error ? err.stack : err}`))
    .finally(() => investigateLog(t, `was afflicted with a hallucination of type /datum/hallucination/${k} by ${forced ? "an external source" : "hallucination status"}. `, InvestigateSubject.Hallucinations));
  return true;
}

/** handle_hallucinations(): one point a life tick, and something every 10 to 60 seconds */
const nextHallucination = new WeakMap<Mob, number>();
world.events.on("metabolize", (m: Mob) => {
  if (!(m instanceof Carbon)) return;
  const c = m as Carbon & { hallucination?: number };
  if (!c.hallucination || c.hallucination <= 0) return;
  c.hallucination = Math.max(0, c.hallucination - 1);
  if (Date.now() < (nextHallucination.get(c) ?? 0)) return;
  nextHallucination.set(c, Date.now() + rand(100, 600) * 100);
  hallucinate(c, undefined, false);
});

registerType("/obj/effect/hallucination", HalEffect);
registerType("/obj/effect/hallucination/fake_door_lock", FakeDoorLock);
registerType("/obj/effect/hallucination/danger", DangerHal);
void namesFile;

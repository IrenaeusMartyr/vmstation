// Magical traumas and the Criminal trauma. Ported from datums/brain_damage/magic.dm and the beepsky trauma in
// special.dm. Spells and curses cause these, and unlike ordinary traumas they reach out into the world: light burns
// a lumiphobe, a poltergeist throws things at its victim, athaumasia makes you immune to magic, and a phantom only
// you can see stalks you across the station. The Criminal is hunted by an imaginary Securitron
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { dirTo } from "@vmstation/shared";
import { Effect } from "../effects/effects";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { registerTraumaBehaviour, type Trauma } from "./traumas";
import { lit } from "../quirks";
import { pick, prob, rand, pTheir } from "../util";

const e = escapeHtml;

/** A hallucination only its victim (and ghosts) can see */
export class PrivateHallucination extends Effect {
  override type = "/obj/effect/hallucination/simple";
  victim: Mob | null = null;
  visibleTo(m: Mob) {
    return m === this.victim || m instanceof Observer;
  }
  /** Through walls and all */
  override stepTowards(target: Atom): boolean {
    const t = this.getTurf()?.getStep(dirTo(this.x, this.y, target.x, target.y));
    if (!t) return false;
    this.forceMove(t);
    return true;
  }
}
/** bluespace_stream (special.dm): a pathway only its seer can see, slipping them through to its twin when touched */
export class BluespaceStream extends PrivateHallucination {
  override type = "/obj/effect/hallucination/simple/bluespace_stream";
  linkedTo: BluespaceStream | null = null;
  override initialize() {
    super.initialize();
    this.icon = "icons/effects/effects";
    this.iconState = "bluestream";
    this.layer = 4.1;
    this.addTimer(() => this.qdel(), 300);
  }
  // Ignores the parent's return value, as the original does
  override attackHand(user: Mob) {
    if (user !== this.victim || !this.linkedTo) return false;
    const slipIn = pick(["slides sideways in an odd way, and disappears", "jumps into an unseen dimension",
      `sticks one leg straight out, wiggles ${pTheir(user)} foot, and is suddenly gone`, "stops, then blinks out of reality",
      "is pulled into an invisible vortex, vanishing from sight"]);
    const slipOut = pick(["silently fades in", "leaps out of thin air", "appears", "walks out of an invisible doorway", "slides out of a fold in spacetime"]);
    user.toChat("<span class='notice'>You try to align with the bluespace stream...</span>");
    void user.doAfter(20, this).then((ok) => {
      const twin = this.linkedTo;
      if (!ok || !twin) return;
      world.spawn("/obj/effect/temp_visual/bluespace_fissure", this.getTurf());
      world.spawn("/obj/effect/temp_visual/bluespace_fissure", twin.getTurf());
      user.forceMove(twin.getTurf());
      // The user is left out of the first message
      for (const m of world.mobsInView(user, 7)) if (m !== user && m.client && !m.isBlind()) m.toChat(`<span class='warning'>${user.name} ${slipIn}.</span>`);
      user.visibleMessage(`<span class='warning'>${user.name} ${slipOut}.</span>`, "<span class='notice'>...and find your way to the other side.</span>");
    });
    return true;
  }
}
/** playsound_local(): a sound only the victim hears */
const soundFor = (m: Mob, file: string, volume: number, extra: { loop?: boolean; channel?: string; stop?: boolean } = {}) => m.client?.sendSound({ file: file.replace(/\.ogg$/, ""), volume, ...extra });
const corner = (h: Human) => world.turfAt(h.x + pick([-12, 12]), h.y + pick([-12, 12]), h.z) ?? h.getTurf();
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

registerTraumaBehaviour("/datum/brain_trauma/magic/lumiphobia", {
  life(t: Trauma) {
    const h = t.owner;
    const turf = h.loc;
    if (!turf || turf !== h.getTurf() || !lit(h.getTurf()!)) return;
    if (world.time > (t.data.nextWarning ?? 0)) {
      h.toChat("<span class='warning'><b>The light burns you!</b></span>");
      t.data.nextWarning = world.time + 100;
    }
    h.adjustFireLoss(3);
  },
});

registerTraumaBehaviour("/datum/brain_trauma/magic/poltergeist", {
  life(t: Trauma) {
    if (!prob(4)) return;
    const h = t.owner;
    // The most violent thing in sight (anything will do if nothing hurts)
    let best: Item | null = null;
    let most = -1;
    for (const turf of world.turfsInRange(h.getTurf()!, 5)) {
      for (const i of turf.contents) {
        if (!(i instanceof Item) || i.anchored || !world.lineOfSight(h.getTurf()!, turf)) continue;
        if (i.throwforce > most) {
          most = i.throwforce;
          best = i;
        }
      }
    }
    const target = h.getTurf();
    if (target) best?.throwAt(target, 8, 2, null);
  },
});

registerTraumaBehaviour("/datum/brain_trauma/magic/antimagic", {
  gain: (t) => void t.owner.traits.add(Trait.AntiMagic),
  lose: (t) => void t.owner.traits.delete(Trait.AntiMagic),
});

registerTraumaBehaviour("/datum/brain_trauma/magic/stalker", {
  gain(t: Trauma) {
    t.data.stalker = makePhantom(t.owner);
  },
  lose(t: Trauma) {
    (t.data.stalker as PrivateHallucination | null)?.qdel();
  },
  life(t: Trauma) {
    const h = t.owner;
    if (h.stat !== Stat.Conscious) return;
    let s = t.data.stalker as PrivateHallucination | null;
    // Not even nullspace keeps it at bay
    if (!s || s.destroyed || !s.loc || s.z !== h.z) {
      s?.qdel();
      s = t.data.stalker = makePhantom(h);
    }
    if (dist(h, s) <= 1) {
      h.playSound("sound/magic/demon_attack1.ogg", 50);
      h.visibleMessage(`<span class='warning'>${e(h.name)} is torn apart by invisible claws!</span>`, "<span class='userdanger'>Ghostly claws tear your body apart!</span>");
      h.applyDamage(rand(20, 45), "brute", pick(["chest", "head", "l_arm", "r_arm", "l_leg", "r_leg"]));
    } else if (prob(50)) s.stepTowards(h);
    // The heartbeat while it's close
    const close = dist(h, s) <= 8;
    if (close && !t.data.close) soundFor(h, "sound/health/slowbeat.ogg", 40, { loop: true, channel: "heartbeat" });
    else if (!close && t.data.close) soundFor(h, "sound/health/slowbeat.ogg", 0, { channel: "heartbeat", stop: true });
    t.data.close = close;
  },
});
function makePhantom(h: Human) {
  const p = world.spawn<PrivateHallucination>("/obj/effect/hallucination/simple/stalker_phantom", corner(h));
  p.victim = h;
  p.name = "???";
  p.desc = "It's coming closer...";
  p.icon = "icons/mob/lavaland/lavaland_monsters.dmi";
  p.iconState = "curseblob";
  return p;
}

// ---- Criminal: the imaginary Securitron ----
export class ImaginarySecuritron extends PrivateHallucination {
  override type = "/obj/effect/hallucination/simple/securitron";
  override initialize() {
    super.initialize();
    this.name = pick(["officer Beepsky", "officer Johnson", "officer Pingsky"]);
    this.desc = "The LAW is coming.";
    this.icon = "icons/mob/aibots.dmi";
    this.iconState = "secbot-c";
    this.chase();
  }
  /** SSfastprocess: it closes in fast */
  chase() {
    this.addTimer(() => {
      if (this.destroyed) return;
      const v = this.victim;
      if (v && prob(60)) {
        this.stepTowards(v);
        if (prob(5)) v.toChat(`<span class='name'>${e(this.name)}</span> exclaims, "<span class='robotic'>Level 10 infraction alert!</span>"`);
      }
      this.chase();
    }, 2);
  }
}
function makeSecuritron(h: Human) {
  const b = world.spawn<ImaginarySecuritron>("/obj/effect/hallucination/simple/securitron", corner(h));
  b.victim = h;
  return b;
}
registerTraumaBehaviour("/datum/brain_trauma/special/beepsky", {
  gain(t: Trauma) {
    t.data.beepsky = makeSecuritron(t.owner);
  },
  lose(t: Trauma) {
    (t.data.beepsky as ImaginarySecuritron | null)?.qdel();
  },
  life(t: Trauma) {
    const h = t.owner;
    let b = t.data.beepsky as ImaginarySecuritron | null;
    if (!b || b.destroyed || !b.loc || b.z !== h.z) {
      b?.qdel();
      b = t.data.beepsky = prob(30) ? makeSecuritron(h) : null;
      if (!b) return;
    }
    if (dist(h, b) >= 10 && prob(20)) {
      b.qdel();
      b = t.data.beepsky = makeSecuritron(h);
    }
    if (h.stat !== Stat.Conscious) {
      if (prob(20)) soundFor(h, "sound/voice/beepsky/iamthelaw.ogg", 50);
      return;
    }
    if (dist(h, b) <= 1) {
      soundFor(h, "sound/weapons/egloves.ogg", 50);
      h.visibleMessage(`<span class='warning'>${e(h.name)}'s body jerks as if it was shocked.</span>`, "<span class='userdanger'>You feel the fist of the LAW.</span>");
      h.adjustStaminaLoss(rand(40, 70));
      b.qdel();
      t.data.beepsky = null;
      return;
    }
    if (prob(20) && dist(h, b) <= 8) soundFor(h, "sound/voice/beepsky/criminal.ogg", 40);
  },
});

// Athaumasia (and anything else anti-magic): magic projectiles fizzle
world.events.on("mobProjectileHit", (target: Living, p: { isType(p: string): boolean; nodamage: boolean; damage: number }, out: { deflect: boolean; blocked?: boolean }) => {
  if (!(target instanceof Living) || !target.traits.has(Trait.AntiMagic) || !p.isType("/obj/item/projectile/magic")) return;
  target.visibleMessage(`<span class='warning'>${e(target.name)} seems unaffected by the magic!</span>`);
  p.nodamage = true;
  p.damage = 0;
  out.blocked = true;
});

registerType("/obj/effect/hallucination/simple", PrivateHallucination);
registerType("/obj/effect/hallucination/simple/securitron", ImaginarySecuritron);
registerType("/obj/effect/hallucination/simple/bluespace_stream", BluespaceStream);

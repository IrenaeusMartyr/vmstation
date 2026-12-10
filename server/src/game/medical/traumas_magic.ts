// Magical traumas and the Criminal trauma. Ported from datums/brain_damage/magic.dm and the beepsky trauma in
// special.dm. Spells and curses cause these, and unlike ordinary traumas they reach out into the world: light burns
// a lumiphobe, a poltergeist throws things at its victim, athaumasia makes you immune to magic, and a phantom only
// you can see stalks you across the station. The Criminal is hunted by an imaginary Securitron
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { dirTo } from "@vmstation/shared";
import { Effect } from "../effects/effects";
import type { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { BrainTrauma, registerTrauma, SHADOW_SPECIES_LIGHT_THRESHOLD } from "./traumas";
import { getLumcount } from "../lighting";
import { takeBodypartDamage, takeOverallDamage } from "../mobs/bodyparts";
import { pick, prob, rand, pTheir } from "../util";

const e = escapeHtml;
/** TRAUMA_TRAIT */
const TRAUMA_TRAIT = "trauma";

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
/** locate(owner.x + pick(-12, 12), owner.y + pick(-12, 12), owner.z): a random corner */
const corner = (C: Carbon) => world.turfAt(C.x + pick([-12, 12]), C.y + pick([-12, 12]), C.z);
/** get_dist(): -1 when either is gone */
const getDist = (a: Atom, b: Atom | null) => (b ? Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) : -1);

// ---- magic.dm: caused by spells and curses, these blur the line between imagination and reality ----

class Lumiphobia extends BrainTrauma {
  private nextDamageWarning = 0;
  override onLife() {
    const o = this.owner!;
    const T = o.loc;
    if (!(T instanceof Turf)) return;
    // If there's enough light, start dying
    if (getLumcount(T) <= SHADOW_SPECIES_LIGHT_THRESHOLD) return;
    if (world.time > this.nextDamageWarning) {
      o.toChat("<span class='warning'><b>The light burns you!</b></span>");
      // Avoid spamming
      this.nextDamageWarning = world.time + 100;
    }
    takeOverallDamage(o, 0, 3);
  }
}

class Poltergeist extends BrainTrauma {
  override onLife() {
    if (!prob(4)) return;
    const o = this.owner!;
    const T = o.getTurf();
    if (!T) return;
    // So it can pick up items with 0 throwforce if there's nothing else
    let mostViolent = -1;
    let throwing: Item | null = null;
    for (const I of world.view(T, 5)) {
      if (!(I instanceof Item) || I.anchored) continue;
      if (I.throwforce > mostViolent) {
        mostViolent = I.throwforce;
        throwing = I;
      }
    }
    throwing?.throwAt(o, 8, 2);
  }
}

class Antimagic extends BrainTrauma {
  override onGain() {
    this.owner!.traits.add(Trait.AntiMagic, TRAUMA_TRAIT);
    super.onGain();
  }
  override onLose(silent = false) {
    this.owner!.traits.delete(Trait.AntiMagic, TRAUMA_TRAIT);
    super.onLose(silent);
  }
}

class Stalker extends BrainTrauma {
  stalker: PrivateHallucination | null = null;
  /** For the heartbeat */
  private closeStalker = false;
  override onGain() {
    this.createStalker();
    super.onGain();
  }
  private createStalker() {
    const o = this.owner!;
    const p = world.spawn<PrivateHallucination>("/obj/effect/hallucination/simple/stalker_phantom", corner(o));
    p.victim = o;
    p.name = "???";
    p.desc = "It's coming closer...";
    p.icon = "icons/mob/lavaland/lavaland_monsters.dmi";
    p.iconState = "curseblob";
    this.stalker = p;
  }
  override onLose(silent = false) {
    this.stalker?.qdel();
    this.stalker = null;
    super.onLose(silent);
  }
  override onLife() {
    const o = this.owner!;
    // Dead and unconscious people are not interesting to the psychic stalker
    if (o.stat !== Stat.Conscious) return;
    // Not even nullspace will keep it at bay
    if (!this.stalker || this.stalker.destroyed || !this.stalker.loc || this.stalker.z !== o.z) {
      this.stalker?.qdel();
      this.createStalker();
    }
    const s = this.stalker!;
    if (getDist(o, s) <= 1) {
      o.playSound("sound/magic/demon_attack1.ogg", 50);
      o.visibleMessage(`<span class='warning'>${e(o.name)} is torn apart by invisible claws!</span>`, "<span class='userdanger'>Ghostly claws tear your body apart!</span>");
      takeBodypartDamage(o, rand(20, 45));
    } else if (prob(50)) s.stepTowards(o);
    if (getDist(o, s) <= 8) {
      if (!this.closeStalker) {
        soundFor(o, "sound/health/slowbeat.ogg", 40, { loop: true, channel: "heartbeat" });
        this.closeStalker = true;
      }
    } else if (this.closeStalker) {
      soundFor(o, "sound/health/slowbeat.ogg", 0, { channel: "heartbeat", stop: true });
      this.closeStalker = false;
    }
  }
}

registerTrauma("/datum/brain_trauma/magic/lumiphobia", Lumiphobia);
registerTrauma("/datum/brain_trauma/magic/poltergeist", Poltergeist);
registerTrauma("/datum/brain_trauma/magic/antimagic", Antimagic);
registerTrauma("/datum/brain_trauma/magic/stalker", Stalker);

// ---- special.dm's Criminal: the imaginary Securitron ----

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
  /** process() on SSfastprocess: it closes in fast, through walls and all */
  private chase() {
    this.addTimer(() => {
      if (this.destroyed) return;
      const v = this.victim;
      if (prob(60) && v) {
        this.stepTowards(v);
        if (prob(5)) v.toChat(`<span class='name'>${e(this.name)}</span> exclaims, "<span class='robotic'>Level 10 infraction alert!"</span>`);
      }
      this.chase();
    }, 2);
  }
}

class Criminal extends BrainTrauma {
  beepsky: ImaginarySecuritron | null = null;
  override onGain() {
    this.createSecuritron();
    super.onGain();
  }
  private createSecuritron() {
    const o = this.owner!;
    const b = world.spawn<ImaginarySecuritron>("/obj/effect/hallucination/simple/securitron", corner(o));
    b.victim = o;
    this.beepsky = b;
  }
  private dropSecuritron() {
    this.beepsky?.qdel();
    this.beepsky = null;
  }
  override onLose(silent = false) {
    this.dropSecuritron();
    super.onLose(silent);
  }
  override onLife() {
    const o = this.owner!;
    if (!this.beepsky || this.beepsky.destroyed || !this.beepsky.loc || this.beepsky.z !== o.z) {
      this.dropSecuritron();
      if (prob(30)) this.createSecuritron();
      else return;
    }
    if (getDist(o, this.beepsky) >= 10 && prob(20)) {
      this.dropSecuritron();
      this.createSecuritron();
    }
    if (o.stat !== Stat.Conscious) {
      if (prob(20)) soundFor(o, "sound/voice/beepsky/iamthelaw.ogg", 50);
      return;
    }
    if (getDist(o, this.beepsky) <= 1) {
      soundFor(o, "sound/weapons/egloves.ogg", 50);
      o.visibleMessage(`<span class='warning'>${e(o.name)}'s body jerks as if it was shocked.</span>`, "<span class='userdanger'>You feel the fist of the LAW.</span>");
      takeBodypartDamage(o, 0, 0, rand(40, 70));
      this.dropSecuritron();
    }
    // With the Securitron gone the distance is -1, and the warning can still sound
    if (prob(20) && getDist(o, this.beepsky) <= 8) soundFor(o, "sound/voice/beepsky/criminal.ogg", 40);
  }
}
registerTrauma("/datum/brain_trauma/special/beepsky", Criminal);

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

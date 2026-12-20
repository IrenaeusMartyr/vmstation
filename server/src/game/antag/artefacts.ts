// Wizard artefacts. Ported from modules/antagonists/wizard/equipment/artefact.dm and the cursed heart in
// surgery/organs/heart.dm.
//
// The veil render tears a hole in reality that something comes out of (a singularity, a herd of cows, clowns...);
// a null rod seals it. The scrying orb lets its holder see everything, and staring into it sends your spirit out.
// The necromantic stone raises the dead as skeleton thralls in Roman armour, three at a time. The voodoo doll,
// linked by a small item someone has handled, lets you hurt, steer and speak through them. The warp whistle whisks
// you off to somewhere safe on the station. The cursed heart has to be pumped by hand; the wizard's version heals you
import { world } from "../../engine/world";
import { BLOOD_VOLUME_MAXIMUM } from "../reagents/blood_types";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists, subtypesOf } from "../../engine/typetree";
import { CARDINALS } from "@vmstation/shared";
import { Effect, TempVisual } from "../effects/effects";
import { Human, Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { Organ, insertOrgan } from "../medical/organs";
import { Heart } from "../medical/internal_organs/heart";
import { peek } from "../forensics";
import { doTeleport, findSafeTurf, TELEPORT_CHANNEL_MAGIC } from "../effects/teleport";
import { ghostize } from "../mobs/observer";
import { registerUI } from "../ui";
import { pick, prob, dir2text } from "../util";
import { log, LogCategory } from "../../log";
import { addClientColour, removeClientColour } from "../client_colour";
import { Singularity } from "../power/singularity";
import { PROCESS_KILL } from "../../controllers/master";
import { moodOf } from "../mood";
import { BRAIN_TRAUMA_SEVERE, gainTrauma } from "../medical/traumas";


const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

// ---- the veil render ----
export class VeilRender extends Item {
  override type = "/obj/item/veilrender";
  charges = 1;
  spawnAmt = 1;
  activateDescriptor = "reality";
  rendDesc = "You should run now.";
  spawnFast = 0;
  override attackSelf(user: Mob) {
    if (this.charges <= 0) return user.toChat("<span class='danger'>The unearthly energies that powered the blade are now dormant.</span>");
    const rend = world.spawn<Rend>("/obj/effect/rend", user.getTurf());
    rend.spawnPath = pathOf(resolvedVars(this.type).spawnType) ?? "/obj/singularity/wizard";
    rend.spawnAmtLeft = this.spawnAmt;
    rend.desc = this.rendDesc;
    rend.spawnFast = !!this.spawnFast;
    this.charges--;
    user.visibleMessage(`<span class='boldannounce'>${e(this.name)} hums with power as ${e(user.name)} deals a blow to ${e(this.activateDescriptor)} itself!</span>`);
    log(LogCategory.Game, `${user.userkey} tore open a rend (${rend.spawnPath}) at ${user.x},${user.y},${user.z}`);
  }
}
/** Below this, someone has nothing left to lose to the sight of the tear */
const ALREADY_GONE = 15;
/** /obj/singularity/wizard: the tear in the fabric of reality. It only drifts and eats */
export class RealityTear extends Singularity {
  override type = "/obj/singularity/wizard";
  override process(): unknown {
    if (this.destroyed) return PROCESS_KILL;
    this.move();
    this.eat();
    return undefined;
  }
  /** attack_tk(): whoever looks into it with their mind sees what is there */
  override attackTk(user: Mob) {
    if (!(user instanceof Carbon)) return;
    const mood = moodOf(user);
    // They've already seen it and are about to die, or are just too insane to care
    if (mood && mood.sanity < ALREADY_GONE) return;
    user.toChat("<span class='userdanger'>OH GOD! NONE OF IT IS REAL! NONE OF IT IS REEEEEEEEEEEEEEEEEEEEEEEEAL!</span>");
    if (mood) mood.sanity = 0;
    for (const lore of subtypesOf(BRAIN_TRAUMA_SEVERE)) gainTrauma(user, lore);
    this.addTimer(() => {
      if (user.destroyed || user.stat === Stat.Dead) return;
      user.vomit(0, true, true, 3, true);
      user.spewOrgan(3, 2);
      user.death();
    }, 10000);
  }
}
registerType("/obj/singularity/wizard", RealityTear);
/** The tear: something comes through every couple of seconds, once nobody is standing in it */
export class Rend extends Effect {
  override type = "/obj/effect/rend";
  spawnPath = "/mob/living/simple_animal/cow";
  spawnAmtLeft = 20;
  spawnFast = false;
  override initialize() {
    super.initialize();
    this.density = true;
    this.tick();
  }
  tick() {
    this.addTimer(() => {
      if (this.destroyed) return;
      if (this.spawnFast || !this.getTurf()?.contents.some((c) => (c as Mob).isMob?.())) {
        if (typeExists(this.spawnPath)) world.spawn(this.spawnPath, this.getTurf());
        if (--this.spawnAmtLeft <= 0) return this.qdel();
      }
      this.tick();
    }, 2000);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/nullrod")) {
      user.visibleMessage(`<span class='danger'>${e(user.name)} seals ${e(this.name)} with ${e(item.name)}.</span>`);
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- the scrying orb ----
export class ScryingOrb extends Item {
  override type = "/obj/item/scrying";
  currentOwner: Mob | null = null;
  override initialize() {
    super.initialize();
    this.watch();
  }
  /** process(): whoever holds it sees everything */
  watch() {
    this.addTimer(() => {
      if (this.destroyed) return;
      // get(loc, /mob): up through bags and boxes, stopping at the floor
      let holder: Atom | null = this.loc;
      for (let i = 0; i < 8 && holder && !holder.isTurf() && !(holder as Mob).isMob?.(); i++) holder = holder.loc;
      if (holder && !(holder as Mob).isMob?.()) holder = null;
      const h = holder as Mob | null;
      if (this.currentOwner && this.currentOwner !== h) {
        this.currentOwner.toChat("<span class='notice'>Your otherworldly vision fades...</span>");
        (this.currentOwner as Living).traits?.delete(Trait.XrayVision);
        (this.currentOwner as Living).updateSight?.();
        (this.currentOwner as Living).traits?.delete(Trait.SixthSense);
        this.currentOwner = null;
      }
      if (!this.currentOwner && h) {
        this.currentOwner = h;
        h.toChat("<span class='notice'>You can see...everything!</span>");
        (h as Living).traits?.add(Trait.XrayVision);
        (h as Living).updateSight?.();
        (h as Living).traits?.add(Trait.SixthSense);
      }
      this.watch();
    }, 2000);
  }
  override attackSelf(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(user.name)} stares into ${e(this.name)}, their eyes glazing over.</span>`);
    ghostize(user, true);
  }
}

// ---- the necromantic stone ----
export class NecromanticStone extends Item {
  override type = "/obj/item/necromantic_stone";
  thralls = new Set<Human>();
  unlimited = 0;
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Human)) return super.attack(target, user);
    if (!(user instanceof Human) || !user.adjacent(target)) return;
    if (target.stat !== Stat.Dead) return user.toChat("<span class='warning'>This artifact can only affect the dead!</span>");
    // Bring a wandering ghost back to their body first
    const ghost = [...world.players].find((p) => (p.mob as { body?: Mob } | null)?.body === target);
    if (ghost) ghost.setMob(target);
    if (!target.client) return user.toChat("<span class='warning'>There is no soul connected to this body...</span>");
    this.checkThralls();
    if (this.thralls.size >= 3 && !this.unlimited) return user.toChat("<span class='warning'>This artifact can only affect three undead at a time!</span>");
    world.events.emit("setSpecies", target, "skeleton");
    target.revive(true, true);
    this.thralls.add(target);
    target.toChat(`<span class='userdanger'>You have been revived by </span><B>${e(user.realName)}!</B>`);
    target.toChat("<span class='userdanger'>They're your master now, assist them even if it costs you your new life!</span>");
    this.equipRoman(target);
    this.desc = `A shard capable of resurrecting humans as skeleton thralls${this.unlimited ? "." : `, ${this.thralls.size}/3 active thralls.`}`;
    log(LogCategory.Game, `${user.userkey} raised ${target.userkey}/${target.realName} as a skeleton thrall`);
  }
  /** Fallen thralls turn to dust and free up a place */
  checkThralls() {
    if (this.unlimited) return;
    for (const h of [...this.thralls]) {
      if (h.destroyed) this.thralls.delete(h);
      else if (h.stat === Stat.Dead) {
        this.thralls.delete(h);
        (h as Human & { dust?(): void }).dust?.();
      }
    }
  }
  /** Skeletons always seem to wear Roman armour */
  equipRoman(h: Human) {
    for (const i of [...h.contents]) if (i instanceof Item && !(i instanceof Organ)) {
      h.unequip(i, true);
      i.forceMove(h.getTurf());
    }
    const put = (path: string, slot: Parameters<Human["equipToSlot"]>[1]) => typeExists(path) && h.equipToSlot(world.spawn(path, h), slot, true);
    put(pick(["/obj/item/clothing/head/helmet/roman", "/obj/item/clothing/head/helmet/roman/legionnaire"]), "head");
    put("/obj/item/clothing/under/costume/roman", "w_uniform");
    put("/obj/item/clothing/shoes/roman", "shoes");
    put("/obj/item/twohanded/spear", "back");
    for (const p of ["/obj/item/shield/riot/roman", "/obj/item/claymore"]) if (typeExists(p)) h.putInHands(world.spawn(p, h.getTurf()));
  }
}

// ---- the voodoo doll ----
export class VoodooDoll extends Item {
  override type = "/obj/item/voodoo";
  target: Human | null = null;
  possible: Human[] = [];
  link: Item | null = null;
  cooldownTime = 3000;
  cooldown = 0;
  /** fire_act(): whoever it's linked to catches too */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    if (this.target) {
      this.target.adjustFireStacks(20);
      this.target.igniteMob();
      this.hint(this.target, true);
    }
    return super.fireAct(exposedTemperature, exposedVolume);
  }
  override attackBy(item: Item, user: Mob) {
    if (this.target && this.cooldown < world.time) {
      const zone = user.zoneSelected ?? "chest";
      if (item.isHot()) {
        this.target.toChat("<span class='userdanger'>You suddenly feel very hot</span>");
        this.target.bodytemperature += 50;
        this.hint(this.target);
      } else if (item.sharpness || item.isType("/obj/item/pen")) {
        this.target.toChat(`<span class='userdanger'>You feel a stabbing pain in ${e(zone.replace("_", " "))}!</span>`);
        this.target.paralyze(4000);
        this.hint(this.target);
      } else if (item.isType("/obj/item/bikehorn")) {
        this.target.toChat("<span class='userdanger'>HONK</span>");
        this.target.client?.sendSound({ file: "sound/items/airhorn", volume: 100 });
        this.target.earDeaf += 3;
        this.hint(this.target);
      }
      this.cooldown = world.time + this.cooldownTime;
      return true;
    }
    if (!this.link && item.loc === user && item.wClass <= 2) {
      if (!user.transferItemTo(item, this)) return true;
      this.link = item;
      user.toChat(`You attach ${e(item.name)} to the doll.`);
      this.updateTargets();
      return true;
    }
    return super.attackBy(item, user);
  }
  /** Everyone alive whose prints are on the linked item */
  updateTargets() {
    this.possible = [];
    const prints = this.link ? peek(this.link)?.fingerprints : null;
    if (!prints?.size) return;
    for (const m of world.mobs) if (m instanceof Human && m.stat !== Stat.Dead && prints.has(m.fingerprint)) this.possible.push(m);
  }
  override attackSelf(user: Mob) {
    if (!this.target && this.possible.length) {
      user.client?.openWindow({ id: `picker:voodoo${this.id}`, kind: "picker", title: "Select your victim!", width: 280, height: 320, data: { ui: "voodoo", action: "pick", arg: "v", extra: { d: this.id }, options: this.possible.map((h) => ({ id: String(h.id), name: h.realName })) } });
      return;
    }
    const zone = user.zoneSelected ?? "chest";
    if (zone === "chest" && this.link) {
      this.target = null;
      this.link.forceMove(user.getTurf());
      user.toChat(`<span class='notice'>You remove the ${e(this.link.name)} from the doll.</span>`);
      this.link = null;
      this.updateTargets();
      return;
    }
    const t = this.target;
    if (!t || this.cooldown >= world.time) return;
    switch (zone) {
      case "mouth":
        user.client?.openWindow({ id: `voodoosay${this.id}`, kind: "textinput", title: "Voodoo", width: 320, height: 160, data: { ui: "voodoo", action: "say", arg: "text", extra: { d: this.id }, prompt: "What would you like the victim to say", maxLength: 200 } });
        break;
      case "eyes":
        // See through their eyes for ten seconds
        user.eye = t;
        this.addTimer(() => {
          if (user.eye === t) user.eye = null;
        }, 10000);
        break;
      case "l_leg":
      case "r_leg":
        user.toChat("<span class='notice'>You move the doll's legs around.</span>");
        t.step(pick(CARDINALS));
        break;
      case "l_arm":
      case "r_arm": {
        // click_random_mob(): they lash out at whoever is next to them
        const near = world.mobsInView(t, 1).filter((m) => m !== t);
        if (near.length) t.attackHand?.(pick(near));
        this.hint(t);
        break;
      }
      case "head":
        user.toChat("<span class='notice'>You smack the doll's head with your hand.</span>");
        t.dizziness += 10;
        t.toChat("<span class='warning'>You suddenly feel as if your head was hit with a hammer!</span>");
        this.hint(t, true);
        break;
    }
    this.cooldown = world.time + this.cooldownTime;
  }
  /** GiveHint(): the victim feels which way the doll is */
  hint(victim: Human, force = false) {
    const here = this.getTurf();
    if (!here) return;
    if (prob(50) || force) {
      const dx = Math.sign(here.x - victim.x);
      const dy = Math.sign(here.y - victim.y);
      const dir = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0);
      victim.toChat(`<span class='notice'>You feel a dark presence from ${dir2text(dir) || "nearby"}</span>`);
    }
    if (prob(20) || force) victim.toChat(`<span class='notice'>You feel a dark presence from ${e(here.area.name)}</span>`);
  }
}
registerUI("voodoo", (p, action, params) => {
  const d = world.get(Number(params.d));
  const u = p.mob;
  if (!(d instanceof VoodooDoll) || !u || d.loc !== u) return;
  if (action === "pick") {
    const v = world.get(Number(params.v));
    if (v instanceof Human && d.possible.includes(v)) d.target = v;
  } else if (action === "say" && d.target) {
    const text = String(params.text ?? "").slice(0, 200);
    if (!text.trim()) return;
    d.target.say(text);
    log(LogCategory.Game, `${u.userkey} made ${d.target.userkey ?? "npc"}/${d.target.realName} say "${text}" with a voodoo doll`);
    d.cooldown = world.time + d.cooldownTime;
  }
});

// ---- the warp whistle ----
export class WarpWhistle extends Item {
  override type = "/obj/item/warpwhistle";
  /** 0 usable, 1 in use, 2 cooling down */
  state = 0;
  lastUser: Living | null = null;
  override attackSelf(user: Mob) {
    if (!(user instanceof Living) || this.state) return;
    this.state = 1;
    this.lastUser = user;
    let t = user.getTurf();
    if (!t) return;
    user.playSound("sound/magic/warpwhistle.ogg", 200, true);
    user.traits.add("immobile" as Trait);
    world.spawn("/obj/effect/temp_visual/tornado", t);
    this.addTimer(() => {
      if (this.interrupted(user)) return;
      user.invisibility = 60;
      user.traits.add(Trait.Godmode);
      this.addTimer(() => {
        if (this.interrupted(user)) return this.endEffect(user);
        // Somewhere far away, preferably
        for (let i = 0; i < 50; i++) {
          const dest = findSafeTurf();
          if (!dest) break;
          if (dest.z !== t!.z || Math.hypot(dest.x - t!.x, dest.y - t!.y) > 50 - i) {
            doTeleport(user, dest, { channel: TELEPORT_CHANNEL_MAGIC });
            t = dest;
            break;
          }
        }
        world.spawn("/obj/effect/temp_visual/tornado", t);
        this.addTimer(() => {
          this.endEffect(user);
          if (this.interrupted(user)) return;
          this.state = 2;
          this.addTimer(() => (this.state = 0), 4000);
        }, 2000);
      }, 2000);
    }, 2000);
  }
  interrupted(user: Living) {
    if (user.destroyed || this.destroyed) {
      this.state = 0;
      return true;
    }
    return false;
  }
  endEffect(user: Living) {
    user.invisibility = 0;
    user.traits.delete(Trait.Godmode);
    user.traits.delete("immobile" as Trait);
  }
  override qdel() {
    if (this.state === 1 && this.lastUser) this.endEffect(this.lastUser);
    super.qdel();
  }
}
/** The tornado sweeps in from the side */
export class Tornado extends TempVisual {
  override type = "/obj/effect/temp_visual/tornado";
  override initialize() {
    super.initialize();
    this.pixelX = 500;
    this.addTimer(() => (this.pixelX = 0), 200);
    this.addTimer(() => (this.pixelX = -500), 3800);
  }
}

// ---- the cursed heart ----
export class CursedHeart extends Heart {
  override type = "/obj/item/organ/heart/cursed";
  override iconBase = "cursedheart";
  override decayFactor = 0;
  lastPump = 0;
  /** So we're not constantly recreating colour datums */
  addColour = true;
  pumpDelay = 3000;
  bloodLoss = 100;
  healBrute = 0;
  healBurn = 0;
  healOxy = 0;
  override attack(target: Mob, user: Mob) {
    if (target !== user || !(user instanceof Human)) return super.attack(target, user);
    user.playSound("sound/effects/singlebeat.ogg", 40, true);
    insertOrgan(user, this, user);
  }
  override onInsert(h: Human) {
    this.lastPump = world.time;
    h.toChat("<span class='userdanger'>Your heart has been replaced with a cursed one, you have to pump this one manually otherwise you'll die!</span>");
    h.addAction({ id: `cursedheart_${this.id}`, name: "Pump your blood", icon: this.icon, state: "cursedheart-on", use: (m) => this.pump(m) });
  }
  override onRemove(h: Human) {
    h.removeAction(`cursedheart_${this.id}`);
    removeClientColour(h, "/datum/client_colour/cursed_heart_blood");
  }
  pump(m: Mob) {
    if (!(m instanceof Human) || this.loc !== m) return;
    if (world.time < this.lastPump + (this.pumpDelay - 1000)) return m.toChat("<span class='userdanger'>Too soon!</span>");
    this.lastPump = world.time;
    m.playSound("sound/effects/singlebeat.ogg", 40, true);
    m.toChat("<span class='notice'>Your heart beats.</span>");
    if (m.noBlood()) return;
    m.bloodVolume = Math.min(m.bloodVolume + this.bloodLoss * 0.5, BLOOD_VOLUME_MAXIMUM);
    removeClientColour(m, "/datum/client_colour/cursed_heart_blood");
    this.addColour = true;
    m.adjustBruteLoss(-this.healBrute);
    m.adjustFireLoss(-this.healBurn);
    m.adjustOxyLoss(-this.healOxy);
  }
  /** on_life(): every beat missed drains blood and reddens the screen, until the next pump (only while connected to
   * pump it). It replaces the heart's own */
  override onLife() {
    if (world.time <= this.lastPump + this.pumpDelay) return;
    const h = this.owner;
    if (!(h instanceof Human) || !h.client) {
      // They can't control disconnects
      this.lastPump = world.time;
      return;
    }
    if (h.noBlood()) return;
    h.bloodVolume = Math.max(h.bloodVolume - this.bloodLoss, 0);
    h.toChat("<span class='userdanger'>You have to keep pumping your blood!</span>");
    if (this.addColour) {
      // Bloody screen so real
      addClientColour(h, "/datum/client_colour/cursed_heart_blood");
      this.addColour = false;
    }
  }
}

registerType("/obj/item/veilrender", VeilRender);
registerType("/obj/effect/rend", Rend);
registerType("/obj/item/scrying", ScryingOrb);
registerType("/obj/item/necromantic_stone", NecromanticStone);
registerType("/obj/item/voodoo", VoodooDoll);
registerType("/obj/item/warpwhistle", WarpWhistle);
registerType("/obj/effect/temp_visual/tornado", Tornado);
registerType("/obj/item/organ/heart/cursed", CursedHeart);

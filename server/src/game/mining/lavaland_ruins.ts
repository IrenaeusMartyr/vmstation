// The things in lavaland's ruins, ported from modules/ruins/objects_and_mobs/necropolis_gate.dm and sin_ruins.dm,
// ruins/lavalandruin_code/puzzle.dm, mining/lavaland/ash_flora.dm, the magic mirror from structures/mirror.dm, and
// dice with the Die of Fate (items/dice.dm, awaymissions/mission_code/Academy.dm)
import { Flora } from "../objects/flora";
import { Effect } from "../effects/effects";
import { KitchenKnife } from "../items/hand_tools";
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable, ThrownThing } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { caltropCrossed } from "../components/caltrop";
import { registerType } from "../../engine/registry";
import { typeExists, initial } from "../../engine/typetree";
import { Storage } from "../items/storage";
import { Structure } from "../objects/structures";
import { Mirror } from "../objects/furniture";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { allSpecies } from "../mobs/species";
import { SKIN_TONES, accessories } from "../mobs/appearance_data";
import { notifyGhosts } from "../mobs/observer";
import { Chasm, Lava } from "../turfs/turfs";
import { registerUI } from "../ui";
import { explosion } from "../explosion";
import { forceContractDisease, makeDisease } from "../disease/disease";
import { markHellbound } from "../antag/devil";
import { AntagDatum, registerAntag } from "../antag/antag";
import { CustomObjective } from "../antag/objective";
import { type Spell, TargetedSpell, registerSpell, createSpell, mindAddSpell } from "../spells/spell";
import { doSmoke } from "../effects/smoke";
import { ALL_DIRS, CARDINALS, dirOffset, dirTo } from "@vmstation/shared";
import { monkeyize } from "../genetics/mutations";
import { messageAdmins } from "../announce";
import { pollGhosts } from "../ghost_poll";
import { equipOutfit, landmarks } from "../jobs";
import { flashColor, getEdgeTargetTurf, pick, prob, rand, shuffle } from "../util";
import { log, LogCategory } from "../../log";
import { Mind, minds } from "../mind";
import { isWizard } from "../antag/wizard";

const e = escapeHtml;
const ALERT = (p: Mob, id: string, message: string, buttons: string[], ui: string, action: string, extra: Record<string, unknown>) =>
  p.client?.openWindow({ id: `alert:${id}`, kind: "alert", title: "", width: 380, height: 160, data: { message, buttons, ui, action, arg: "answer", extra } });

// ================= the necropolis gate =================
/** The gate's sight blocker: it blocks sight a tile or two north of the gate */
export class OpacityBlocker extends Structure {
  override type = "/obj/structure/opacity_blocker";
  override destroy() {
    if (this.forceDelete) super.destroy();
  }
  forceDelete = false;
}

export class NecropolisGate extends Structure {
  override type = "/obj/structure/necropolis_gate";
  open = false;
  changingOpenness = false;
  locked = false;
  sightBlocker: OpacityBlocker | null = null;
  sightBlockerDistance = 1;
  override initialize() {
    super.initialize();
    this.dir = 2;
    if (this.isType("/obj/structure/necropolis_gate/locked")) this.locked = true;
    if (this.isType("/obj/structure/necropolis_gate/legion_gate")) this.sightBlockerDistance = 2;
    const t = this.blockerTurf();
    if (t) {
      this.sightBlocker = world.spawn<OpacityBlocker>("/obj/structure/opacity_blocker", t);
      this.sightBlocker.pixelY = -32 - 32 * this.sightBlockerDistance;
    }
    this.iconState = "gate_bottom";
    this.updateIcon();
  }
  blockerTurf(): Turf | null {
    const t = this.getTurf();
    return t ? world.turfAt(t.x, t.y + this.sightBlockerDistance, t.z) : null;
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [{ icon: "icons/effects/96x96", state: "gate_top", layer: 2 }, { icon: "icons/effects/96x96", state: "gate_dais", layer: -0.5 }];
    if (!this.open) o.push({ icon: "icons/effects/96x96", state: "door", layer: 2.1 });
    return o;
  }
  // ON_BORDER_1: only the south edge is blocked
  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    const here = this.getTurf();
    if (here && from === here && target.y < here.y) return !this.density;
    if (here && target === here && from && from.y < here.y) return !this.density;
    return true;
  }
  override checkExit(mover: Movable, target: Turf): boolean {
    const here = this.getTurf();
    if (here && target.y < here.y) return !this.density;
    return true;
  }
  override destroy() {
    // Indestructible, except to admins
  }
  override attackHand(user: Mob) {
    if (this.locked) {
      user.toChat(`<span class='boldannounce'>It's ${this.open ? "stuck open" : "locked"}.</span>`);
      return true;
    }
    void this.toggleTheGate(user);
    return true;
  }
  async toggleTheGate(user: Mob | null, _legionDamaged = false): Promise<boolean> {
    if (this.changingOpenness) return false;
    this.changingOpenness = true;
    const t = this.getTurf()!;
    const wait = (ds: number) => new Promise((r) => setTimeout(r, ds * 100));
    if (this.open) {
      world.spawn("/obj/effect/temp_visual/necropolis", t);
      this.visibleMessage("<span class='boldwarning'>The door slams closed!</span>");
      await wait(1);
      t.playSound("sound/effects/stonedoor_openclose.ogg", 300, true);
      await wait(1);
      this.density = true;
      await wait(1);
      const bt = this.blockerTurf();
      if (bt && this.sightBlocker) this.sightBlocker.forceMove(bt);
      await wait(2.5);
      t.playSound("sound/magic/clockwork/invoke_general.ogg", 30, true);
      this.open = false;
    } else {
      this.open = true;
      world.spawn("/obj/effect/temp_visual/necropolis/open", t);
      await wait(2);
      this.visibleMessage("<span class='warning'>The door starts to grind open...</span>");
      t.playSound("sound/effects/stonedoor_openclose.ogg", 300, true);
      await wait(22);
      this.sightBlocker?.forceMove(this);
      await wait(5);
      this.density = false;
      await wait(5);
    }
    this.updateIcon();
    this.changingOpenness = false;
    void user;
    return true;
  }
}

/** The legion gate: knock, and something horrible comes out */
export class LegionGate extends NecropolisGate {
  override type = "/obj/structure/necropolis_gate/legion_gate";
  override attackHand(user: Mob) {
    if (!this.open && !this.changingOpenness) {
      ALERT(user, `legiongate${this.id}`, "You think this might be a bad idea...", ["Proceed", "Abort"], "legiongate", "knock", { gate: this.id });
      return true;
    }
    return super.attackHand(user);
  }
  async knock(user: Mob) {
    if (this.open || this.changingOpenness || !user.adjacent(this) || user.incapacitated()) return;
    user.visibleMessage(`<span class='warning'>${e(user.name)} knocks on ${e(this.name)}...</span>`, `<span class='boldannounce'>You tentatively knock on ${e(this.name)}...</span>`);
    user.playSound("sound/effects/shieldbash.ogg", 100, true);
    await new Promise((r) => setTimeout(r, 5000));
    if (this.locked) return user.toChat(`<span class='boldannounce'>It's ${this.open ? "stuck open" : "locked"}.</span>`);
    await this.toggleTheGate(user);
  }
  override async toggleTheGate(user: Mob | null, legionDamaged = false) {
    if (this.open) return false;
    const ok = await super.toggleTheGate(user, legionDamaged);
    if (!ok) return false;
    this.locked = true;
    const t = this.getTurf()!;
    this.visibleMessage("<span class='userdanger'>Something horrible emerges from the Necropolis!</span>");
    if (legionDamaged) {
      messageAdmins("Legion took damage while the necropolis gate was closed, and has released itself!");
      log(LogCategory.Game, "Legion took damage while the necropolis gate was closed and released itself.");
    } else {
      messageAdmins(`${e(user?.userkey ?? "Unknown")} has released Legion!`);
      log(LogCategory.Game, `${user?.userkey ?? "Unknown"} released Legion.`);
    }
    for (const p of world.players) {
      if (p.mob?.z !== this.z) continue;
      p.toChat("<span class='userdanger'>Discordant whispers flood your mind in a thousand voices. Each one speaks your name, over and over. Something horrible has been released.</span>");
      p.sendSound({ file: "sound/creatures/legion_spawn.ogg", volume: 100 });
      flashColor(p.mob, "#FF0000", 50);
    }
    notifyGhosts(`Legion has been released in the ${e(t.area.name)}!`, { source: this, action: "jump" });
    return true;
  }
}
registerUI("legiongate", (p, action, params) => {
  const g = world.get(Number(params.gate));
  if (action === "knock" && params.answer === "Proceed" && g instanceof LegionGate && p.mob) void g.knock(p.mob);
});
// Legion hurt while the gate's still shut lets itself out
world.events.on("legionDamaged", () => {
  for (const g of world.instancesOf(LegionGate)) if (!g.open) void g.toggleTheGate(null, true);
});

export class NecropolisArch extends Structure {
  override type = "/obj/structure/necropolis_arch";
  override initialize() {
    super.initialize();
    this.iconState = "arch_bottom";
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return [{ icon: "icons/effects/160x160", state: "arch_top", layer: 2 }];
  }
  override destroy() {}
}

// ================= stone tiles: boss arena floors =================
const STABLE = 0, COLLAPSE_ON_CROSS = 1, DESTROY_ON_CROSS = 2, UNIQUE_EFFECT = 3;
export class StoneTile extends Structure {
  override type = "/obj/structure/stone_tile";
  tileKey = "pristine_tile";
  tileRandomSpriteMax = 24;
  fallOnCross = STABLE;
  fallen = false;
  falling = false;
  override initialize() {
    super.initialize();
    this.iconState = `${this.tileKey}${rand(1, this.tileRandomSpriteMax)}`;
  }
  override destroy() {
    if (this.fallen) super.destroy();
  }
  override crossed(thing: Movable) {
    if (this.falling || this.fallen) return;
    const t = this.getTurf();
    if (!(t instanceof Lava) && !(t instanceof Chasm)) return;
    if (this.fallOnCross === COLLAPSE_ON_CROSS || this.fallOnCross === DESTROY_ON_CROSS) {
      const heavyItem = thing instanceof Item && thing.wClass >= 4;
      const heavyMob = thing instanceof Living && thing.isType("/mob/living/carbon");
      if (heavyItem || heavyMob) void this.collapse();
    } else if (this.fallOnCross === UNIQUE_EFFECT) this.crossedEffect(thing);
  }
  crossedEffect(_thing: Movable) {}
  async collapse() {
    this.falling = true;
    const breakIt = this.fallOnCross === DESTROY_ON_CROSS;
    this.playSound("sound/effects/pressureplate.ogg", 50, true);
    await new Promise((r) => setTimeout(r, 500));
    this.playSound(breakIt ? "sound/effects/break_stone.ogg" : "sound/mecha/mechmove04.ogg", 50, true);
    this.alpha = 0;
    this.pixelY -= 3;
    this.fallen = true;
    if (breakIt) this.addTimer(() => super.destroy(), 10);
    else this.addTimer(() => {
      this.alpha = 255;
      this.pixelY += 3;
      this.falling = this.fallen = false;
    }, 55 + 30);
  }
}

// ================= the sin ruins =================
/** Greed's slot machine: clone damage on every pull, and a d20 of fate for the lucky */
export class CursedSlotMachine extends Structure {
  override type = "/obj/structure/cursed_slot_machine";
  winProb = 5;
  inUse = false;
  override attackHand(user: Mob) {
    if (!(user instanceof Human) || this.inUse) return true;
    this.inUse = true;
    user.adjustCloneLoss(20);
    if (user.stat !== Stat.Conscious) {
      user.toChat("<span class='userdanger'>No... just one more try...</span>");
      user.gib();
    } else user.visibleMessage(`<span class='warning'>${e(user.name)} pulls ${e(this.name)}'s lever with a glint in their eyes!</span>`, "<span class='warning'>You feel a draining as you pull the lever, but you know it'll be worth it.</span>");
    this.iconState = "slots2";
    this.playSound("sound/lavaland/cursed_slot_machine.ogg", 50, false);
    this.addTimer(() => this.determineVictor(user), 50);
    return true;
  }
  determineVictor(user: Mob) {
    this.iconState = "slots1";
    this.inUse = false;
    if (prob(this.winProb)) {
      this.playSound("sound/lavaland/cursed_slot_machine_jackpot.ogg", 50, false);
      world.spawn("/obj/structure/cursed_money", this.getTurf());
      if (!user.destroyed) user.toChat("<span class='boldwarning'>You've hit jackpot. Laughter echoes around you as your reward appears in the machine's place.</span>");
      this.qdel();
    } else if (!user.destroyed) user.toChat("<span class='boldwarning'>Fucking machine! Must be rigged. Still... one more try couldn't hurt, right?</span>");
  }
}
export class CursedMoney extends Structure {
  override type = "/obj/structure/cursed_money";
  override initialize() {
    super.initialize();
    this.addTimer(() => {
      this.visibleMessage(`<span class='warning'>${e(this.name)} falls in on itself, canvas rotting away and contents vanishing.</span>`);
      this.qdel();
    }, 600);
  }
  override attackHand(user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(user.name)} opens the bag and and removes a die. The bag then vanishes.</span>`, "<span class='boldwarning'>You open the bag...!</span><br><span class='danger'>And see a bag full of dice. Confused, you take one... and the bag vanishes.</span>");
    const die = world.spawn<Item>("/obj/item/dice/d20/fate/one_use", user.getTurf());
    user.putInHands(die);
    this.qdel();
    return true;
  }
}
/** Gluttony's wall: only the overweight get through (and morphs) */
export class GluttonyWall extends Effect {
  override type = "/obj/effect/gluttony";
  override canPass(mover: Movable): boolean {
    if (mover instanceof Human) {
      if (mover.nutrition >= 600) {
        mover.visibleMessage(`<span class='warning'>${e(mover.name)} pushes through ${e(this.name)}!</span>`, "<span class='notice'>You've seen and eaten worse than this.</span>");
        return true;
      }
      mover.toChat(`<span class='warning'>You're repulsed by even looking at ${e(this.name)}. Only a pig could force themselves to go through it.</span>`);
    }
    return mover.isType("/mob/living/simple_animal/hostile/morph");
  }
}
/** Envy's knife: you become whoever you stab */
export class EnvyKnife extends KitchenKnife {
  override type = "/obj/item/kitchen/knife/envy";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !(user instanceof Human) || !(target instanceof Human) || user.realName === target.realName) return;
    user.realName = target.realName;
    // dna.transfer_identity(): their looks become yours
    Object.assign(user, { skinTone: target.skinTone, hairStyle: target.hairStyle, hairColor: target.hairColor, facialHairStyle: target.facialHairStyle, facialHairColor: target.facialHairColor, eyeColor: target.eyeColor, gender: target.gender, dnaUE: target.dnaUE, features: { ...target.features } });
    if (target.speciesId !== user.speciesId) user.setSpecies(target.speciesId);
    user.updateName();
    user.updateIcon();
    user.visibleMessage(`<span class='warning'>${e(user.name)}'s appearance shifts into ${e(target.name)}'s!</span>`, "<span class='boldannounce'>They think they're <i>sooo</i> much better than you. Not anymore, they won't.</span>");
  }
}

// ---- the magic mirror (and pride's) ----
const MIRROR_BADMIN = 1, MIRROR_MAGIC = 2, MIRROR_PRIDE = 4;
export class MagicMirror extends Mirror {
  override type = "/obj/structure/mirror/magic";
  choosableRaces: string[] = [];
  override initialize() {
    super.initialize();
    const flag = this.isType("/obj/structure/mirror/magic/pride") ? MIRROR_PRIDE : this.isType("/obj/structure/mirror/magic/badmin") ? MIRROR_BADMIN : MIRROR_MAGIC;
    if (this.isType("/obj/structure/mirror/magic/lesser")) this.choosableRaces = allSpecies().filter((s) => s.id !== "dwarf").map((s) => s.id);
    else for (const s of allSpecies()) {
      if (s.changesourceFlags & flag) this.choosableRaces.push(s.id);
    }
  }
  override attackHand(user: Mob) {
    if (!(user instanceof Human)) return false;
    user.client?.openWindow({ id: `picker:magicmirror${this.id}`, kind: "picker", title: "Magical Grooming", width: 260, height: 220, data: { ui: "magicmirror", action: "choice", arg: "choice", extra: { m: this.id }, options: ["name", "race", "gender", "hair", "eyes"].map((x) => ({ id: x, name: x })) } });
    return true;
  }
  curse(_user: Mob) {}
}
export class PrideMirror extends MagicMirror {
  override type = "/obj/structure/mirror/magic/pride";
  /** The ground splits under you and drops you onto the space ruins level */
  override curse(user: Mob) {
    user.visibleMessage(`<span class='danger'><B>The ground splits beneath ${e(user.name)} as their hand leaves the mirror!</B></span>`, "<span class='notice'>Perfect. Much better! Now <i>nobody</i> will be able to resist yo-</span>");
    const t = user.getTurf();
    if (!t) return;
    const levels = world.levelsWithTrait("space");
    const dest = levels.length ? world.turfAt(t.x, t.y, pick(levels).z) : null;
    world.changeTurf(t, "/turf/open/chasm");
    if (dest) user.forceMove(dest);
  }
}
registerUI("magicmirror", (p, action, params) => {
  const m = world.get(Number(params.m));
  const u = p.mob;
  if (!(m instanceof MagicMirror) || !(u instanceof Human) || !u.adjacent(m)) return;
  const pickWin = (title: string, options: { id: string; name: string }[], act: string) => p.openWindow({ id: `picker:magicmirror2${m.id}`, kind: "picker", title, width: 300, height: 400, data: { ui: "magicmirror", action: act, arg: "value", extra: { m: m.id }, options } });
  const ask = (prompt: string, act: string) => p.openWindow({ id: `textinput:magicmirror${m.id}`, kind: "textinput", title: prompt, width: 300, height: 170, data: { ui: "magicmirror", action: act, arg: "value", extra: { m: m.id }, prompt, maxLength: 42 } });
  const done = () => {
    u.updateName();
    u.updateIcon();
    m.curse(u);
  };
  const hex = (v: unknown) => (/^#?[0-9a-f]{6}$/i.test(String(v)) ? `#${String(v).replace("#", "")}` : null);
  const value = String(params.value ?? "");
  switch (action) {
    case "choice":
      if (params.choice === "name") ask("Who are we again?", "name");
      else if (params.choice === "race") pickWin("What are we again?", m.choosableRaces.map((r) => ({ id: r, name: r })), "race");
      else if (params.choice === "gender") {
        if (u.gender !== "male" && u.gender !== "female") return;
        ALERT(u, `mirrorgender${m.id}`, u.gender === "male" ? "Become a Witch?" : "Become a Warlock?", ["Yes", "No"], "magicmirror", "gender", { m: m.id });
      } else if (params.choice === "hair") ALERT(u, `mirrorhair${m.id}`, "Hair style or hair color?", ["Style", "Color"], "magicmirror", "hair", { m: m.id });
      else if (params.choice === "eyes") ask("Choose your eye color (#rrggbb)", "eyes");
      return;
    case "name": {
      const n = value.replace(/[<>]/g, "").trim().slice(0, 42);
      if (!n) return;
      u.realName = u.name = n;
      return done();
    }
    case "race":
      if (!m.choosableRaces.includes(value)) return;
      u.setSpecies(value);
      if (u.species.useSkintones) pickWin("Choose your skin tone:", Object.keys(SKIN_TONES).map((s) => ({ id: s, name: s })), "skintone");
      return done();
    case "skintone":
      if (SKIN_TONES[value]) u.skinTone = value;
      return u.updateIcon();
    case "gender":
      if (params.answer !== "Yes") return;
      u.gender = u.gender === "male" ? "female" : "male";
      u.toChat(u.gender === "female" ? "<span class='notice'>Man, you feel like a woman!</span>" : "<span class='notice'>Whoa man, you feel like a man!</span>");
      return done();
    case "hair":
      if (params.answer === "Style") {
        // "So you just want to use a mirror then?"
        Mirror.prototype.attackHand.call(m, u);
        m.curse(u);
        return;
      }
      return ask("Choose your hair color (#rrggbb)", "haircolor");
    case "haircolor": {
      const c = hex(value);
      if (!c) return;
      u.hairColor = c;
      if (u.gender === "male") u.facialHairColor = c;
      return done();
    }
    case "eyes": {
      const c = hex(value);
      if (!c) return;
      u.eyeColor = c;
      return done();
    }
  }
});

// ================= dice =================
/** rigged: how loaded the die is */
export enum DiceRig {
  NotRigged = 1,
  BasicallyRigged = 2,
  TotallyRigged = 3,
}
/** Dice whose update_icon() does nothing */
const DICE_WITHOUT_FACES = ["/obj/item/dice/d100", "/obj/item/dice/eightbd20", "/obj/item/dice/fourdd6"] as const;

/** /obj/item/dice (dice.dm) */
export class Dice extends Item {
  override type = "/obj/item/dice";
  sides = 6;
  result: number | string | null = null;
  /** entries should match up to sides var if used */
  specialFaces: string[] = [];
  microwaveRiggable = true;
  rigged = DiceRig.NotRigged;
  riggedValue: number | string | null = null;
  /** dice.dm d4: a caltrop, 4 damage */
  override crossed(thing: Movable) {
    if (this.isType("/obj/item/dice/d4")) caltropCrossed(this, thing, 4);
  }
  override initialize() {
    super.initialize();
    if (!this.result) this.result = rand(1, this.sides);
    if (this.isType("/obj/item/dice/d6/space") && prob(10)) this.name = "spess cube";
    this.updateIcon();
  }
  /** update_icon(): the face it landed on */
  override buildOverlays(): Overlay[] {
    if (DICE_WITHOUT_FACES.some((t) => this.isType(t))) return [];
    return [{ icon: this.icon, state: `${this.iconState}-${this.result}` }];
  }
  /** diceroll(): a loaded die lands on its value (a basically rigged one only some of the time), d00s count in tens,
   * and dice with special faces show the face */
  diceroll(user: Mob | null): number | string | null {
    this.result = rand(1, this.sides);
    if (this.rigged !== DiceRig.NotRigged && this.result !== this.riggedValue) {
      if (this.rigged === DiceRig.BasicallyRigged && prob(Math.min(Math.max((1 / (this.sides - 1)) * 100, 25), 80))) this.result = this.riggedValue;
      else if (this.rigged === DiceRig.TotallyRigged) this.result = this.riggedValue;
    }
    const ret = this.result;
    // Daredevil isn't as good as he used to be
    const fakeResult = rand(1, this.sides);
    let comment = "";
    if (this.sides === 20 && this.result === 20) comment = "NAT 20!";
    else if (this.sides === 20 && this.result === 1) comment = "Ouch, bad luck.";
    this.updateIcon();
    if (initial(this.type, "iconState") === "d00") this.result = (Number(this.result) - 1) * 10;
    if (this.specialFaces.length === this.sides) this.result = this.specialFaces[Number(this.result) - 1];
    // Dice was rolled in someone's hand
    if (user) user.visibleMessage(`${e(user.name)} has thrown ${e(this.name)}. It lands on ${this.result}. ${comment}`, `<span class='notice'>You throw ${e(this.name)}. It lands on ${this.result}. ${comment}</span>`, `<span class='italics'>You hear ${e(this.name)} rolling, it sounds like a ${fakeResult}.</span>`);
    // Dice was thrown and is coming to rest
    else if (!this.throwing) this.visibleMessage(`<span class='notice'>${e(this.name)} rolls to a stop, landing on ${this.result}. ${comment}</span>`);
    return ret;
  }
  override attackSelf(user: Mob) {
    this.diceroll(user);
  }
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null) {
    this.diceroll(this.thrownBy instanceof Mob ? this.thrownBy : null);
    return super.throwImpact(hitAtom, TT);
  }
  /** microwave_act(): microwaved, it's loaded on whatever it last showed */
  override microwaveAct(M: Atom | null) {
    if (this.microwaveRiggable) {
      this.rigged = DiceRig.BasicallyRigged;
      this.riggedValue = this.result;
    }
    return super.microwaveAct(M);
  }
}

/** bag of dice (dice.dm): the standard set, with one special die picked for it */
export class DiceBag extends Storage {
  override type = "/obj/item/storage/pill_bottle/dice";
  populateContents() {
    const specialDie = pick(["1", "2", "fudge", "space", "00", "8bd20", "4dd6", "100"]);
    if (specialDie === "1") world.spawn("/obj/item/dice/d1", this);
    if (specialDie === "2") world.spawn("/obj/item/dice/d2", this);
    world.spawn("/obj/item/dice/d4", this);
    world.spawn("/obj/item/dice/d6", this);
    if (specialDie === "fudge") world.spawn("/obj/item/dice/fudge", this);
    if (specialDie === "space") world.spawn("/obj/item/dice/d6/space", this);
    world.spawn("/obj/item/dice/d8", this);
    world.spawn("/obj/item/dice/d10", this);
    if (specialDie === "00") world.spawn("/obj/item/dice/d00", this);
    world.spawn("/obj/item/dice/d12", this);
    world.spawn("/obj/item/dice/d20", this);
    if (specialDie === "8bd20") world.spawn("/obj/item/dice/eightbd20", this);
    if (specialDie === "4dd6") world.spawn("/obj/item/dice/fourdd6", this);
    if (specialDie === "100") world.spawn("/obj/item/dice/d100", this);
  }
}

/** The Die of Fate: twenty fates, for ordinary humans only */
export class DieOfFate extends Dice {
  override type = "/obj/item/dice/d20/fate";
  reusable = true;
  used = false;
  restricted(user: Mob) {
    return !(user instanceof Human) || !user.userkey || isWizard(user);
  }
  override diceroll(user: Mob | null) {
    const roll = super.diceroll(user);
    if (this.used || !user) return roll;
    if (this.restricted(user)) {
      user.toChat("<span class='warning'>You feel the magic of the dice is restricted to ordinary humans!</span>");
      return roll;
    }
    if (!this.reusable) this.used = true;
    this.getTurf()?.visibleMessage?.(`<span class='userdanger'>${e(this.name)} flares briefly.</span>`);
    this.addTimer(() => this.effect(user as Human, Number(roll)), 10);
    return roll;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped?.(user, slot);
    if (this.restricted(user)) {
      user.toChat("<span class='warning'>You feel the magic of the dice is restricted to ordinary humans! You should leave it alone.</span>");
      user.dropItem(this);
    }
  }
  /** effect(): the twenty fates */
  effect(user: Human, roll: number) {
    const T = this.getTurf() ?? user.getTurf();
    if (!T) return;
    const say = (m: string) => T.visibleMessage(`<span class='userdanger'>${m}</span>`);
    const dropLocation = T;
    const smoke = () => doSmoke(0, dropLocation);
    switch (roll) {
      case 1:
        // Dust
        say(`${e(user.name)} turns to dust!`);
        markHellbound(user);
        user.dust();
        break;
      case 2:
        // Death
        say(`${e(user.name)} suddenly dies!`);
        user.death();
        break;
      case 3: {
        // Swarm of creatures
        say(`A swarm of creatures surround ${e(user.name)}!`);
        const U = user.getTurf();
        if (U) for (const direction of ALL_DIRS) {
          const S = U.getStep(direction);
          if (S) world.spawn("/mob/living/simple_animal/hostile/netherworld", S);
        }
        break;
      }
      case 4:
        // Destroy equipment: everything in them that isn't an implant
        say(`Everything ${e(user.name)} is holding and wearing disappears!`);
        for (const I of [...user.contents]) {
          if (!(I instanceof Item) || I.isType("/obj/item/implant")) continue;
          if (user.isEquipped(I)) user.unequip(I, true);
          I.qdel();
        }
        break;
      case 5:
        // Monkeying
        say(`${e(user.name)} transforms into a monkey!`);
        monkeyize(user);
        break;
      case 6:
        // Cut speed
        say(`${e(user.name)} starts moving slower!`);
        user.movespeedModifiers.set("die_of_fate", 1);
        break;
      case 7: {
        // Throw
        say(`Unseen forces throw ${e(user.name)}!`);
        user.stun(60);
        user.adjustBruteLoss(50);
        const throwTarget = edgeTargetTurf(user, pick([...CARDINALS]));
        if (throwTarget) user.throwAt(throwTarget, 200, 4, null);
        break;
      }
      case 8:
        // Fueltank explosion
        say(`An explosion bursts into existence around ${e(user.name)}!`);
        explosion(user.getTurf(), -1, 0, 2, 0, true, false, 2);
        break;
      case 9:
        // Cold
        say(`${e(user.name)} looks a little under the weather!`);
        forceContractDisease(user, makeDisease("/datum/disease/cold"), false);
        break;
      case 10:
        say("Nothing seems to happen.");
        break;
      case 11: {
        say("A cookie appears out of thin air!");
        const C = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/cookie", dropLocation);
        smoke();
        C.name = "Cookie of Fate";
        break;
      }
      case 12:
        // Healing
        say(`${e(user.name)} looks very healthy!`);
        user.revive(true);
        break;
      case 13:
        // Mad dosh
        say(`Mad dosh shoots out of ${e(this.name)}!`);
        for (const direction of ALL_DIRS) {
          const dirturf = T.getStep(direction);
          if (!dirturf) continue;
          if (rand(0, 1)) world.spawn("/obj/item/stack/spacecash/c1000", dirturf);
          else {
            const M = world.spawn("/obj/item/storage/bag/money", dirturf);
            for (let n = rand(5, 50); n > 0; n--) world.spawn("/obj/item/coin/gold", M);
          }
        }
        break;
      case 14:
        // Free gun
        say("An impressive gun appears!");
        smoke();
        world.spawn("/obj/item/gun/ballistic/revolver/mateba", dropLocation);
        break;
      case 15:
        // A random one-use spellbook
        say("A magical looking book drops to the floor!");
        smoke();
        world.spawn("/obj/item/book/granter/spell/random", dropLocation);
        break;
      case 16: {
        // A servant, and the spell to summon them
        say("A Dice Servant appears in a cloud of smoke!");
        const H = world.spawn<Human>("/mob/living/carbon/human", dropLocation);
        smoke();
        equipOutfit(H, "/datum/outfit/butler");
        const servantMind = new Mind(null);
        minds.push(servantMind);
        const A = new MagicServant();
        servantMind.addAntagDatum(A);
        A.setupMaster(user);
        servantMind.transferTo(H);
        void pollGhosts(`Do you want to play as ${user.realName} Servant?`, 50).then((candidates) => {
          if (!candidates.length || H.destroyed) return;
          const C = pick(candidates);
          messageAdmins(`${e(C.userkey)} was spawned as Dice Servant`);
          C.setMob(H);
        });
        const S = createSpell<SummonMobSpell>("/obj/effect/proc_holder/spell/targeted/summonmob");
        S.targetMob = H;
        mindAddSpell(user, S);
        break;
      }
      case 17:
        // A traitor kit
        say("A suspicious box appears!");
        world.spawn("/obj/item/storage/box/syndicate/bundle_A", dropLocation);
        smoke();
        break;
      case 18:
        // The captain's ID
        say("A golden identification card appears!");
        world.spawn("/obj/item/card/id/captains_spare", dropLocation);
        smoke();
        break;
      case 19:
        // Intrinsic resistance
        say(`${e(user.name)} looks very robust!`);
        user.physiology.bruteMod *= 0.5;
        user.physiology.burnMod *= 0.5;
        break;
      case 20:
        // A free wizard
        say(`Magic flows out of ${e(this.name)} and into ${e(user.name)}!`);
        world.events.emit("makeWizard", user);
        break;
    }
    log(LogCategory.Game, `${user.userkey} rolled ${roll} on ${this.name}`);
  }
}

/** get_edge_target_turf() */
function edgeTargetTurf(A: Atom, direction: number) {
  const T = A.getTurf();
  const L = T ? world.level(T.z) : null;
  if (!T || !L) return null;
  const [dx, dy] = dirOffset(direction);
  const x = dx > 0 ? L.width : dx < 0 ? 1 : T.x;
  const y = dy > 0 ? L.height : dy < 0 ? 1 : T.y;
  return world.turfAt(x, y, T.z);
}

/** /datum/antagonist/magic_servant (antagonists/magic_servant/servant.dm) */
export class MagicServant extends AntagDatum {
  override type = "/datum/antagonist/magic_servant";
  override showNameInCheckAntagonists = true;
  override name = "Magic Servant";
  override showInRoundend = false;
  setupMaster(M: Mob) {
    this.objectives.push(new CustomObjective(this.owner, `Serve ${M.realName ?? M.name}.`));
  }
}

/** /obj/effect/proc_holder/spell/targeted/summonmob: calls the servant to your side */
export class SummonMobSpell extends TargetedSpell {
  override type = "/obj/effect/proc_holder/spell/targeted/summonmob";
  override name = "Summon Servant";
  override desc = "This spell can be used to call your servant, whenever you need it.";
  override chargeMax = 100;
  override clothesReq = false;
  override invocation = "JE VES";
  override invocationType: Spell["invocationType"] = "whisper";
  override range = -1;
  // It can't be improved
  override levelMax = 0;
  override cooldownMin = 100;
  override includeUser = true;
  override actionIconState = "summons";
  targetMob: Living | null = null;
  override cast(_targets: Atom[], user: Mob | null) {
    if (!this.targetMob || !user) return;
    const Start = user.getTurf();
    if (!Start) return;
    for (const direction of ALL_DIRS) {
      const T = Start.getStep(direction);
      // Move(): onto any tile it can enter, ending on the last one
      if (T && !T.density && !T.isBlocked()) this.targetMob.forceMove(T);
    }
  }
}
registerSpell("/obj/effect/proc_holder/spell/targeted/summonmob", SummonMobSpell as unknown as new () => Spell);

// ================= the sliding puzzle =================
/** A piece of the picture drawn on the floor (the empty tile, and where pillars collapse) */
function floorPiece(t: Turf, state: string) {
  const o = world.spawn("/obj/effect/overlay", t);
  o.icon = "icons/vm/puzzle_pieces";
  o.iconState = state;
  o.name = "";
  o.layer = 2.05;
  o.mouseOpacity = 0;
}
const ID_OFFSETS: Record<number, [number, number]> = { 1: [-1, 1], 2: [0, 1], 3: [1, 1], 4: [-1, 0], 5: [0, 0], 6: [1, 0], 7: [-1, -1], 8: [0, -1], 9: [1, -1] };
export class SlidingPuzzle extends Item {
  override type = "/obj/effect/sliding_puzzle";
  elements: PuzzleElement[] = [];
  floorType = "/turf/open/floor/vault";
  finished = false;
  rewardType = "/obj/item/reagent_containers/food/snacks/cookie";
  elementType = "/obj/structure/puzzle_element";
  autoSetup = true;
  emptyTileId = 0;
  puzzleState = "example";
  override initialize() {
    super.initialize();
    if (this.isType("/obj/effect/sliding_puzzle/lavaland")) this.rewardType = "/obj/structure/closet/crate/necropolis/puzzle";
    if (this.isType("/obj/effect/sliding_puzzle/prison")) {
      this.autoSetup = false;
      this.elementType = "/obj/structure/puzzle_element/prison";
    }
    if (this.autoSetup) this.addTimer(() => this.setup(), 1);
  }
  turfFor(id: number): Turf | null {
    const c = this.getTurf();
    const [dx, dy] = ID_OFFSETS[id];
    return c ? world.turfAt(c.x + dx, c.y + dy, c.z) : null;
  }
  checkSetupLocation() {
    for (let id = 1; id <= 9; id++) {
      const t = this.turfFor(id);
      if (!t || t.isType("/turf/closed/indestructible")) return false;
    }
    return true;
  }
  setup() {
    const left = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    this.emptyTileId = left.pop()!;
    const emptyTurf = world.changeTurf(this.turfFor(this.emptyTileId)!, this.floorType);
    floorPiece(emptyTurf, `${this.puzzleState}_${this.emptyTileId}`);
    this.elements = [];
    const spots = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((i) => i !== this.emptyTileId);
    const ids = shuffle([...spots]);
    for (const spot of spots) {
      const t = world.changeTurf(this.turfFor(spot)!, this.floorType);
      const el = world.spawn<PuzzleElement>(this.elementType, t);
      el.source = this;
      el.pieceId = ids.pop()!;
      el.puzzleState = this.puzzleState;
      el.updateIcon();
      this.elements.push(el);
    }
    if (!this.isSolvable()) this.makeSolvable();
  }
  /** elements_in_order(): top row first, left to right */
  inOrder() {
    return [...this.elements].sort((a, b) => b.y - a.y || a.x - b.x);
  }
  isSolvable() {
    const order = this.inOrder().map((e) => e.pieceId);
    let swaps = 0;
    for (let i = 0; i < order.length; i++) for (let j = i; j < order.length; j++) if (order[j] < order[i]) swaps++;
    return swaps % 2 === 0;
  }
  makeSolvable() {
    let [a, b] = [1, 2];
    if (this.emptyTileId === 1 || this.emptyTileId === 2) [a, b] = [4, 5];
    const t1 = this.turfFor(a)!, t2 = this.turfFor(b)!;
    const e1 = this.elements.find((x) => x.loc === t1)!, e2 = this.elements.find((x) => x.loc === t2)!;
    e1.forceMove(t2);
    e2.forceMove(t1);
  }
  validate() {
    if (this.finished) return;
    if (this.elements.length < 8) return void this.qdel();
    for (let id = 1; id <= 9; id++) {
      const el = this.elements.find((x) => x.loc === this.turfFor(id));
      if (id === this.emptyTileId && !el) continue;
      if (!el || el.pieceId !== id) return;
    }
    this.finish();
  }
  finish() {
    this.finished = true;
    for (const m of world.mobsInView(this, 7)) world.fx({ kind: "shake", duration: 700 }, m);
    for (const el of this.elements) el.collapse();
    this.dispenseReward();
  }
  prisoner: Living | null = null;
  dispenseReward() {
    const t = this.getTurf();
    if (!t) return;
    if (this.prisoner) {
      this.prisoner.forceMove(t);
      this.prisoner.notransform = false;
      this.prisoner = null;
      return;
    }
    // A quarter of the time, bubblegum (if there isn't one already)
    if (this.isType("/obj/effect/sliding_puzzle/lavaland") && prob(25) && ![...world.mobs].some((m) => m.isType("/mob/living/simple_animal/hostile/megafauna/bubblegum"))) this.rewardType = "/mob/living/simple_animal/hostile/megafauna/bubblegum";
    if (typeExists(this.rewardType)) world.spawn(this.rewardType, t);
  }
  override destroy() {
    for (const el of this.elements) el.source = null;
    if (this.prisoner && !this.finished) {
      this.prisoner.toChat("<span class='userdanger'>With the cube broken by force, you can feel your body falling apart.</span>");
      this.prisoner.death();
      this.prisoner.qdel();
    }
    super.destroy();
  }
}
export class PuzzleElement extends Structure {
  override type = "/obj/structure/puzzle_element";
  pieceId = 0;
  source: SlidingPuzzle | null = null;
  puzzleState = "example";
  override buildOverlays(): Overlay[] {
    return this.pieceId ? [{ icon: "icons/vm/puzzle_pieces", state: `${this.puzzleState}_small_${this.pieceId}`, layer: 0.1 }] : [];
  }
  /** Move(): only within the 3x3, no diagonals */
  override canStepTo(dest: Turf): boolean {
    const src = this.source?.getTurf();
    const here = this.getTurf();
    if (!src || !here) return false;
    if (Math.abs(dest.x - here.x) + Math.abs(dest.y - here.y) !== 1) return false;
    return Math.max(Math.abs(dest.x - src.x), Math.abs(dest.y - src.y)) <= 1;
  }
  override onLocChanged(old: Atom | null) {
    super.onLocChanged(old);
    this.source?.validate();
  }
  collapse() {
    const t = this.getTurf();
    if (t) floorPiece(t, `${this.puzzleState}_${this.pieceId}`);
    this.addTimer(() => {
      const s = this.source;
      this.source = null;
      this.qdel();
      void s;
    }, 7);
  }
  override destroy() {
    const s = this.source;
    if (s) {
      s.elements = s.elements.filter((x) => x !== this);
      this.source = null;
      s.validate();
    }
    super.destroy();
  }
}
/** The prison cube: a restrained or unconscious victim is locked inside a puzzle */
export class PrisonCube extends Item {
  override type = "/obj/item/prisoncube";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof Living)) return;
    // Handcuffed or unconcious
    if (((target as Human).handcuffed) || target.stat !== Stat.Conscious) {
      if (!puzzleImprison(target)) return user.toChat(`<span class='warning'>${e(this.name)} does nothing.</span>`);
      user.toChat(`<span class='warning'>You trap ${e(target.name)} in the prison cube!</span>`);
      this.qdel();
    } else user.toChat(`<span class='notice'>${e(this.name)} only accepts restrained or unconcious prisoners.</span>`);
  }
}

/** puzzle_imprison(): the prisoner is locked in a sliding puzzle, which throws everything loose around it clear */
export function puzzleImprison(prisoner: Living): boolean {
  const T = prisoner.getTurf();
  if (!T) return false;
  const cube = world.spawn<SlidingPuzzle>("/obj/effect/sliding_puzzle/prison", T);
  if (!cube.checkSetupLocation()) {
    cube.qdel();
    return false;
  }
  // First grab the prisoner and move them temporarily into the generator so they won't get thrown around
  prisoner.notransform = true;
  prisoner.forceMove(cube);
  prisoner.toChat("<span class='userdanger'>You're trapped by the prison cube! You will remain trapped until someone solves it.</span>");
  // Clear the area from objects (and cube user)
  const thingsToThrow: Movable[] = [];
  for (const t of world.turfsInRange(T, 1)) for (const AM of t.contents) if (!AM.anchored) thingsToThrow.push(AM as Movable);
  for (const AM of thingsToThrow) {
    const throwtarget = getEdgeTargetTurf(T, dirTo(T.x, T.y, AM.x, AM.y));
    AM.throwAt(throwtarget, 2, 3);
  }
  // Create puzzle itself
  cube.prisoner = prisoner;
  cube.setup();
  // Move them into random block
  const E = pick(cube.elements);
  prisoner.forceMove(E);
  return true;
}

// ================= ash flora =================
export class AshFlora extends Flora {
  override type = "/obj/structure/flora/ash";
  harvestedName = "shortened mushrooms";
  harvestedDesc = "Some quickly regrowing mushrooms, formerly known to be quite large.";
  needsSharpHarvest = true;
  harvest: unknown = "/obj/item/reagent_containers/food/snacks/grown/ash_flora/shavings";
  harvestAmountLow = 1;
  harvestAmountHigh = 3;
  harvestTime = 60;
  harvestMessageLow = "You pick a mushroom, but fail to collect many shavings from its cap.";
  harvestMessageMed = "You pick a mushroom, carefully collecting the shavings from its cap.";
  harvestMessageHigh = "You harvest and collect shavings from several mushroom caps.";
  harvested = false;
  baseIcon = "";
  regrowthTimeLow = 4800;
  regrowthTimeHigh = 9600;
  origName = "";
  origDesc = "";
  override initialize() {
    super.initialize();
    this.baseIcon = `${this.iconState}${rand(1, 4)}`;
    this.iconState = this.baseIcon;
    this.origName = this.name;
    this.origDesc = this.desc ?? "";
  }
  doHarvest(user: Mob | null) {
    if (this.harvested) return false;
    const n = rand(this.harvestAmountLow, this.harvestAmountHigh);
    const path = typeof this.harvest === "string" ? this.harvest : (this.harvest as { $type?: string } | null)?.$type ?? "";
    if (n) {
      if (user) user.toChat(`<span class='notice'>${n === this.harvestAmountLow ? this.harvestMessageLow : n === this.harvestAmountHigh ? this.harvestMessageHigh : this.harvestMessageMed}</span>`);
      if (typeExists(path)) for (let i = 0; i < n; i++) {
        const it = world.spawn(path, this.getTurf());
        it.pixelX = rand(-4, 4);
        it.pixelY = rand(-4, 4);
      }
    }
    this.iconState = `${this.baseIcon}p`;
    this.name = this.harvestedName;
    this.desc = this.harvestedDesc;
    this.harvested = true;
    this.addTimer(() => {
      this.iconState = this.baseIcon;
      this.name = this.origName;
      this.desc = this.origDesc;
      this.harvested = false;
    }, rand(this.regrowthTimeLow, this.regrowthTimeHigh));
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    if (!this.harvested && this.needsSharpHarvest && item.sharpness) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} starts to harvest from ${e(this.name)} with ${e(item.name)}.</span>`, `<span class='notice'>You begin to harvest from ${e(this.name)} with ${e(item.name)}.</span>`);
      if (await user.doAfter(this.harvestTime, this)) this.doHarvest(user);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.harvested || this.needsSharpHarvest) return super.attackHand(user);
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts to harvest from ${e(this.name)}.</span>`, `<span class='notice'>You begin to harvest from ${e(this.name)}.</span>`);
    void user.doAfter(this.harvestTime, this).then((ok) => ok && this.doHarvest(user));
    return true;
  }
  /** Cacti are caltrops (3-6 damage, 70% of the time) */
  override crossed(thing: Movable) {
    if (this.isType("/obj/structure/flora/ash/cacti")) caltropCrossed(this, thing, 3, 6, 70);
  }
}

registerType("/obj/structure/opacity_blocker", OpacityBlocker);
registerType("/obj/structure/necropolis_gate", NecropolisGate);
registerType("/obj/structure/necropolis_gate/legion_gate", LegionGate);
registerType("/obj/structure/necropolis_arch", NecropolisArch);
registerType("/obj/structure/stone_tile", StoneTile);
registerType("/obj/structure/cursed_slot_machine", CursedSlotMachine);
registerType("/obj/structure/cursed_money", CursedMoney);
registerType("/obj/effect/gluttony", GluttonyWall);
registerType("/obj/item/kitchen/knife/envy", EnvyKnife);
registerType("/obj/structure/mirror/magic", MagicMirror);
registerType("/obj/structure/mirror/magic/pride", PrideMirror);
registerType("/obj/item/dice", Dice);
registerType("/obj/item/storage/pill_bottle/dice", DiceBag);
registerType("/obj/item/dice/d20/fate", DieOfFate);
registerType("/obj/effect/sliding_puzzle", SlidingPuzzle);
registerType("/obj/structure/puzzle_element", PuzzleElement);
registerType("/obj/item/prisoncube", PrisonCube);
registerType("/obj/structure/flora/ash", AshFlora);
registerAntag(MagicServant);

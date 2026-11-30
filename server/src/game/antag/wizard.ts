// The wizard federation sends its regards. Ported from modules/antagonists/wizard + modules/spells.
// Spellbook with the classics: fireball, magic missile, blink, teleport, smoke, disintegrate, knock,
// mutate, ethereal jaunt. EI NATH!
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob, MobAction } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { AntagDatum } from "./antag";
import { registerMode } from "../gamemodes/modes";
import { equipOutfit, landmarks } from "../jobs";
import { explosion } from "../explosion";
import { fireProjectile } from "../combat/weapons";
import { registerUI } from "../ui";
import { Airlock } from "../machinery/doors";
import { Closet } from "../objects/structures";
import { log, LogCategory } from "../../log";
import { pick, rand, shuffle } from "../util";
import { namesFile } from "../strings";
import type { Player } from "../../net/player";
import { Stat, NODROP } from "../../engine/mob";
import { Trait } from "../../engine/traits";

interface Spell {
  id: string;
  name: string;
  desc: string;
  cost: number;
  cooldown: number; // Seconds
  icon: string;
  invocation: string;
  /** targeted spells use the next click */
  targeted?: boolean;
  cast(user: Human, target: Atom | null): void;
}

/** Force Wall: a barrier only its wizard can pass through */
export class WizardForcefield extends Item {
  override type = "/obj/effect/forcefield/wizard";
  override anchored = true;
  override density = true;
  wizard: Mob | null = null;
  override canPass(mover: import("../../engine/movable").Movable) {
    return mover === this.wizard;
  }
  override attackHand() {
    return true;
  }
}

/** structures/traps.dm: stun, flame, frost and quake traps. They recharge for a minute between triggers */
export class Trap extends Item {
  override type = "/obj/structure/trap";
  override anchored = true;
  lastTrigger = -Infinity;
  timeBetweenTriggers = 600;
  charges = Infinity;
  immune = new WeakSet<Mob>();
  override attackHand() {
    return true;
  }
  override crossed(thing: import("../../engine/movable").Movable) {
    if (!(thing instanceof Living) || this.immune.has(thing) || this.lastTrigger + this.timeBetweenTriggers > world.time || this.charges <= 0) return;
    this.lastTrigger = world.time;
    this.charges--;
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} flares brightly!</span>`);
    if (this.isType("/obj/structure/trap/stun")) {
      thing.adjustFireLoss(30);
      thing.paralyze(100);
      thing.toChat("<span class='userdanger'>You're electrocuted by the trap!</span>");
    } else if (this.isType("/obj/structure/trap/fire")) {
      thing.toChat("<span class='danger'><b>Spontaneous combustion!</b></span>");
      thing.paralyze(20);
      world.spawn("/obj/effect/hotspot", this.getTurf());
    } else if (this.isType("/obj/structure/trap/chill")) {
      thing.toChat("<span class='danger'><b>You're frozen solid!</b></span>");
      thing.paralyze(20);
      thing.bodytemperature -= 300;
    } else if (this.isType("/obj/structure/trap/damage")) {
      thing.toChat("<span class='danger'><b>The ground quakes beneath your feet!</b></span>");
      thing.paralyze(100);
      thing.adjustBruteLoss(35);
      world.spawn("/obj/structure/flora/rock", this.getTurf());
    }
    if (this.charges <= 0) this.addTimer(() => this.qdel(), 10);
  }
}

export const SPELLS: Spell[] = [
  { id: "fireball", name: "Fireball", desc: "Fires an explosive fireball at a target. Considered a classic among all wizards.", cost: 2, cooldown: 6, icon: "fireball", invocation: "ONI SOMA", targeted: true,
    cast(u, t) { if (t) { const p = fireProjectile("/obj/item/projectile/magic/aoe/fireball", u.getTurf()!, t, u); if (!p) explosion(t, 0, 1, 2, 2); } } },
  { id: "missile", name: "Magic Missile", desc: "Fires several, slow moving, magic projectiles at nearby targets.", cost: 2, cooldown: 20, icon: "magicm", invocation: "FORTI GY AMA",
    cast(u) { for (const m of world.mobsInView(u, 7)) if (m !== u && m instanceof Living && m.stat !== Stat.Dead) { m.knockdown(30); m.adjustFireLoss(10); m.toChat("<span class='danger'>You're hit by a magic missile!</span>"); } } },
  { id: "blink", name: "Blink", desc: "Randomly teleports you a short distance.", cost: 2, cooldown: 2, icon: "blink", invocation: "",
    cast(u) { const t = u.getTurf()!; for (let i = 0; i < 20; i++) { const d = world.turfAt(t.x + rand(-6, 6), t.y + rand(-6, 6), t.z); if (d && !d.isBlocked()) { u.forceMove(d); break; } } } },
  { id: "teleport", name: "Teleport", desc: "Teleports you to an area of your selection.", cost: 2, cooldown: 60, icon: "spell_teleport", invocation: "SCYAR NILA",
    cast(u) { u.client?.openWindow({ id: "picker:wiztele", kind: "picker", title: "Teleport where?", width: 300, height: 420, data: { ui: "wizspell", action: "teleport", arg: "area", options: [...world.areas.values()].filter((a) => a.turfs.some((t) => t.z === world.stationZ)).map((a) => ({ id: a.type, name: a.name })).sort((a, b) => a.name.localeCompare(b.name)) } }); } },
  { id: "smoke", name: "Smoke", desc: "Spawns a cloud of choking smoke at your location.", cost: 1, cooldown: 12, icon: "smoke", invocation: "",
    cast(u) { for (const m of world.mobsInView(u, 3)) if (m !== u && m instanceof Living) { m.eyeBlind = Math.max(m.eyeBlind, 5); m.adjustOxyLoss(5); } } },
  { id: "disintegrate", name: "Disintegrate", desc: "Charges your hand with an unholy energy that can be used to cause a touched victim to violently explode.", cost: 2, cooldown: 60, icon: "gib", invocation: "EI NATH!!", targeted: true,
    cast(u, t) { if (t instanceof Living && world.adjacent(u, t)) { log(LogCategory.Attack, `${u.ckey} disintegrated ${t.ckey ?? "npc"}/${t.name}`); t.gib(); } else u.toChat("<span class='warning'>You need to be next to them!</span>"); } },
  { id: "knock", name: "Knock", desc: "Opens nearby doors and closets.", cost: 1, cooldown: 10, icon: "knock", invocation: "AULIE OXIN FIERA",
    cast(u) { for (const a of world.inRange(u, 3)) { if (a instanceof Airlock) { a.unbolt(); a.open(true); } if (a instanceof Closet) { a.locked = false; a.open(null); } } } },
  { id: "mutate", name: "Mutate", desc: "Causes you to turn into a hulk and gain laser vision for a short while.", cost: 1, cooldown: 40, icon: "mutate", invocation: "BIRUZ BENNAR",
    cast(u) { u.traits.add(Trait.Hulk); u.addTimer(() => u.traits.delete(Trait.Hulk), 300); u.toChat("<span class='notice'>You feel strong!</span>"); } },
  { id: "jaunt", name: "Ethereal Jaunt", desc: "Turns your form ethereal, temporarily making you invisible and able to pass through walls.", cost: 2, cooldown: 30, icon: "jaunt", invocation: "",
    cast(u) { u.invisibility = 60; u.density = false; u.traits.add(Trait.Jaunting); u.addTimer(() => { u.invisibility = 0; u.density = true; u.traits.delete(Trait.Jaunting); }, 50); } },
  // ---- the rest of the 2019 spellbook ----
  { id: "repulse", name: "Repulse", desc: "This spell throws everything around the user away.", cost: 2, cooldown: 40, icon: "repulse", invocation: "GITTAH WEIGH",
    cast(u) {
      const here = u.getTurf()!;
      for (const a of [...world.inRange(u, 5)]) {
        if (a === u || a.isTurf() || (a as Item & { anchored?: boolean }).anchored) continue;
        const m = a as Atom & { throwAt?(t: Atom, range: number, speed: number, thrower: Atom | null): void };
        const d = Math.max(Math.abs(a.x - here.x), Math.abs(a.y - here.y));
        if (a instanceof Living) {
          if (d === 0) { a.paralyze(100); a.adjustBruteLoss(5); a.toChat("<span class='userdanger'>You're slammed into the floor by the force of the spell!</span>"); continue; }
          a.paralyze(40);
          a.toChat("<span class='userdanger'>You're thrown back by the force of the spell!</span>");
        }
        const dx = Math.sign(a.x - here.x), dy = Math.sign(a.y - here.y);
        const dest = world.turfAt(a.x + dx * (6 - d), a.y + dy * (6 - d), a.z);
        if (dest && m.throwAt) m.throwAt(dest, 6 - d, 1, u);
      }
      u.playSound("sound/magic/repulse.ogg", 80, true);
    } },
  { id: "blind", name: "Blind", desc: "This spell temporarily blinds a single target.", cost: 1, cooldown: 30, icon: "blind", invocation: "STI KALY", targeted: true,
    cast(u, t) { if (t instanceof Living) { t.eyeBlind = Math.max(t.eyeBlind, 10); t.eyeBlurry = Math.max(t.eyeBlurry, 20); t.toChat("<span class='userdanger'>Your eyes cry out in pain!</span>"); } } },
  { id: "forcewall", name: "Force Wall", desc: "Create a magical barrier that only you can pass through.", cost: 1, cooldown: 10, icon: "shield", invocation: "TARCOL MINTI ZHERI",
    cast(u) {
      const here = u.getTurf()!;
      const side = u.dir === 1 || u.dir === 2 ? [4, 8] : [1, 2];
      for (const t of [here, here.getStep(side[0]), here.getStep(side[1])]) {
        if (!t || t.density) continue;
        const wall = world.spawn<Atom & { wizard?: Mob }>("/obj/effect/forcefield/wizard", t);
        wall.wizard = u;
        wall.addTimer?.(() => wall.qdel(), 300);
      }
    } },
  { id: "disabletech", name: "Disable Tech", desc: "This spell disables all weapons, cameras and most other technology in range.", cost: 1, cooldown: 40, icon: "emp", invocation: "NEC CANTIO",
    cast(u) { for (const a of [...world.inRange(u, 3)]) { if (a === u) continue; const d = Math.max(Math.abs(a.x - u.x), Math.abs(a.y - u.y)); a.empAct(d <= 2 ? 1 : 2); } } },
  { id: "summonitem", name: "Summon Item", desc: "This spell can be used to recall a previously marked item to your hand from anywhere in the universe.", cost: 1, cooldown: 10, icon: "summons", invocation: "GAR YOK",
    cast(u) {
      const marked = (u as Human & { markedItem?: Item | null }).markedItem;
      const held = u.getActiveHeld();
      if (!marked || marked.destroyed) {
        if (!held) return u.toChat("<span class='notice'>You must hold the desired item in your hands to mark it for recall.</span>");
        (u as Human & { markedItem?: Item | null }).markedItem = held;
        return u.toChat(`<span class='notice'>You mark ${escapeHtml(held.name)} for recall.</span>`);
      }
      if (held === marked) {
        (u as Human & { markedItem?: Item | null }).markedItem = null;
        return u.toChat(`<span class='notice'>You remove the mark on ${escapeHtml(marked.name)} to use elsewhere.</span>`);
      }
      // Pull it out of whoever or whatever has it
      const holder = marked.loc as (Atom & { unequip?(i: Item, force?: boolean): boolean }) | null;
      if (holder?.unequip) holder.unequip(marked, true);
      marked.forceMove(u.getTurf());
      u.putInHands(marked);
      u.visibleMessage(`<span class='warning'>${escapeHtml(marked.name)} suddenly appears in ${escapeHtml(u.name)}'s hand!</span>`);
    } },
  { id: "charge", name: "Charge", desc: "This spell can be used to recharge a variety of things in your hands, from magical artifacts to electrical components.", cost: 1, cooldown: 60, icon: "charge", invocation: "DIRI CEL",
    cast(u) {
      const held = u.getActiveHeld() ?? u.getInactiveHeld();
      const cell = (held as Item & { cell?: { charge: number; maxcharge: number } | null } | null)?.cell ?? (held && "maxcharge" in held ? (held as unknown as { charge: number; maxcharge: number }) : null);
      if (!held || !cell) return u.toChat("<span class='notice'>You feel magical power surging through your hands, but the feeling rapidly fades...</span>");
      cell.charge = cell.maxcharge;
      held.updateIcon();
      u.toChat(`<span class='notice'>${escapeHtml(held.name)} suddenly feels very warm!</span>`);
    } },
  { id: "mindswap", name: "Mindswap", desc: "This spell allows the user to switch bodies with a target next to them.", cost: 2, cooldown: 60, icon: "mindswap", invocation: "GIN'YU CAPAN", targeted: true,
    cast(u, t) {
      if (!(t instanceof Human) || t === u || !world.adjacent(u, t)) return u.toChat("<span class='warning'>You need to touch a person to swap minds with them!</span>");
      if (t.stat === Stat.Dead) return u.toChat("<span class='warning'>You don't particularly want to be dead!</span>");
      const mine = [...world.players].find((p) => p.mob === u);
      const theirs = [...world.players].find((p) => p.mob === t);
      mine?.setMob(t);
      theirs?.setMob(u);
      for (const m of [u, t]) { m.unconscious(200); m.toChat("<span class='userdanger'>Your mind is wrenched from your body!</span>"); }
      log(LogCategory.Attack, `${mine?.ckey} mindswapped with ${theirs?.ckey ?? "npc"}/${t.realName}`);
    } },
  { id: "barnyard", name: "Barnyard Curse", desc: "This spell dooms an unlucky soul to possess the speech and facial attributes of a barnyard animal.", cost: 2, cooldown: 15, icon: "barn", invocation: "KN'A FTAGHU, PUCK 'BTHNK!", targeted: true,
    cast(u, t) {
      if (!(t instanceof Human) || t === u) return;
      const mask = pick(["/obj/item/clothing/mask/pig/cursed", "/obj/item/clothing/mask/cowmask/cursed", "/obj/item/clothing/mask/horsehead/cursed"]);
      const old = t.slots.wear_mask;
      if (old) { t.unequip(old, true); old.forceMove(t.getTurf()); }
      const m = world.spawn<Item>(mask, t.getTurf());
      t.equipToSlot(m, "wear_mask", true);
      m.itemFlags |= NODROP; // the cursed head is stuck on
      t.visibleMessage(`<span class='danger'>${escapeHtml(t.name)}'s face bursts into flames, which instantly burst outward, leaving behind an animal's head!</span>`);
      t.playSound("sound/magic/cowhead_curse.ogg", 50, true);
    } },
  { id: "the_traps", name: "The Traps!", desc: "Summon a number of traps around you. They will damage and enrage any enemies that step on them.", cost: 1, cooldown: 25, icon: "the_traps", invocation: "CAVERE INSIDIAS",
    cast(u) {
      const spots = [...world.turfsInRange(u, 3)].filter((t) => !t.density && t !== u.getTurf() && !t.contents.some((c) => c.density));
      for (let i = 0; i < 5 && spots.length; i++) {
        const t = spots.splice(rand(0, spots.length - 1), 1)[0];
        const trap = world.spawn<Trap>(pick(["/obj/structure/trap/stun", "/obj/structure/trap/fire", "/obj/structure/trap/chill", "/obj/structure/trap/damage"]), t);
        trap.immune.add(u);
        trap.charges = 1;
      }
    } },
  { id: "timestop", name: "Time Stop", desc: "This spell stops time for everyone except for you, allowing you to move freely while your enemies and even projectiles are frozen.", cost: 2, cooldown: 50, icon: "time", invocation: "TOKI YO TOMARE",
    cast(u) {
      u.playSound("sound/magic/timeparadox2.ogg", 75, true);
      for (const m of world.mobsInView(u, 2)) {
        if (m === u || !(m instanceof Living)) continue;
        m.stun(100);
        m.color = "#888888";
        m.addTimer(() => (m.color = null), 100);
      }
    } },
  { id: "teslablast", name: "Tesla Blast", desc: "Charge up a tesla arc and release it at a random nearby target! It will jump between several targets.", cost: 2, cooldown: 30, icon: "tesla", invocation: "UN'LTD P'WAH!",
    cast(u) {
      u.toChat("<span class='notice'>You start gathering the power.</span>");
      u.addTimer(() => {
        let from: Atom = u;
        let power = 30;
        const hit = new Set<Atom>([u]);
        for (let jumps = 0; jumps < 5 && power > 5; jumps++) {
          const next = world.mobsInView(from, 7).find((m) => m instanceof Living && !hit.has(m) && m.stat !== Stat.Dead) as Living | undefined;
          if (!next) break;
          hit.add(next);
          next.adjustFireLoss(power);
          next.knockdown(30);
          next.visibleMessage(`<span class='danger'>${escapeHtml(next.name)} is struck by a bolt of electricity!</span>`);
          next.playSound("sound/magic/lightningshock.ogg", 50, true);
          from = next;
          power -= 5;
        }
      }, 30);
    } },
  { id: "lightningbolt", name: "Lightning Bolt", desc: "Fire a lightning bolt at your foes! It will jump between targets, but can't knock them down.", cost: 3, cooldown: 20, icon: "lightning", invocation: "UN'LTD P'WAH", targeted: true,
    cast(u, t) {
      if (!(t instanceof Living)) return;
      let from: Living = t;
      const hit = new Set<Atom>([u]);
      let dmg = 30;
      for (let jumps = 0; jumps < 5 && from; jumps++) {
        hit.add(from);
        from.adjustFireLoss(dmg);
        from.visibleMessage(`<span class='danger'>${escapeHtml(from.name)} is struck by a bolt of lightning!</span>`);
        from.playSound("sound/magic/lightningbolt.ogg", 50, true);
        dmg = Math.max(10, dmg - 5);
        const next = world.mobsInView(from, 3).find((m) => m instanceof Living && !hit.has(m) && m.stat !== Stat.Dead) as Living | undefined;
        if (!next) break;
        from = next;
      }
    } },
];

/** Who knows which spells. Wizards, scroll readers and the odd spell implant all go through here */
interface Caster {
  spells: Map<string, number>; // id -> ready at (ms)
  pending: Spell | null;
  /** spells that work without the robe (implants, some scrolls) */
  robeless: Set<string>;
}
const casters = new WeakMap<Human, Caster>();
export function casterOf(h: Human): Caster {
  let c = casters.get(h);
  if (!c) casters.set(h, (c = { spells: new Map(), pending: null, robeless: new Set() }));
  return c;
}
export const spellById = (id: string) => SPELLS.find((s) => s.id === id) ?? null;
export const spellIds = () => SPELLS.map((s) => s.id);
export function knowsSpell(h: Human, id: string) {
  return casters.get(h)?.spells.has(id) ?? false;
}
export function grantSpell(h: Human, id: string, robeless = false) {
  const s = spellById(id);
  if (!s) return false;
  const c = casterOf(h);
  if (robeless) c.robeless.add(id);
  if (c.spells.has(id)) return true;
  c.spells.set(id, 0);
  h.addAction({ id: `spell_${s.id}`, name: s.name, icon: "icons/mob/actions/actions_spells", state: s.icon, use: () => castSpell(h, s) } as MobAction);
  return true;
}
export function revokeSpell(h: Human, id: string) {
  const c = casters.get(h);
  if (!c?.spells.delete(id)) return;
  c.robeless.delete(id);
  h.removeAction(`spell_${id}`);
}
function castSpell(u: Human, s: Spell) {
  if (u.stat !== Stat.Conscious) return;
  const c = casterOf(u);
  const ready = c.spells.get(s.id) ?? 0;
  if (Date.now() < ready) {
    u.toChat(`<span class='notice'>${escapeHtml(s.name)} is still recharging.</span>`);
    return;
  }
  // No robes, no magic. The original rule
  if (!c.robeless.has(s.id) && !(u.slots.wear_suit?.isType("/obj/item/clothing/suit/wizrobe") || u.slots.wear_suit?.isType("/obj/item/clothing/suit/space/hardsuit/wizard")) && s.id !== "blink") {
    u.toChat("<span class='warning'>I don't feel strong enough without my robe.</span>");
    return;
  }
  if (s.targeted) {
    c.pending = s;
    u.toChat(`<span class='notice'>Click a target for ${escapeHtml(s.name)}. (Click yourself to cancel.)</span>`);
    return;
  }
  finishSpell(u, s, null);
}
function finishSpell(u: Human, s: Spell, target: Atom | null) {
  if (s.invocation) u.say(s.invocation);
  s.cast(u, target);
  casterOf(u).spells.set(s.id, Date.now() + s.cooldown * 1000);
  log(LogCategory.Attack, `${u.ckey} cast ${s.name}${target ? ` at ${target.name}` : ""}`);
}

export class Wizard extends AntagDatum {
  override id = "wizard";
  override name = "Wizard";
  override roleColor = "#7b2cbf";
  points = 10;
  get spells(): Map<string, number> {
    return this.body ? casterOf(this.body).spells : new Map();
  }
  override onGain() {
    super.onGain();
    this.rollObjectives(2);
  }
  learn(s: Spell) {
    if (this.body) grantSpell(this.body, s.id);
  }
  cast(s: Spell) {
    if (this.body) castSpell(this.body, s);
  }
  finish(s: Spell, target: Atom | null) {
    if (this.body) finishSpell(this.body, s, target);
  }
}

/** targeted spells eat the next click (hooked from click.ts via the event) */
world.events.on("preClick", (user: Mob, target: Atom, result: { handled: boolean }) => {
  if (!(user instanceof Human)) return;
  const c = casters.get(user);
  if (!c?.pending) return;
  const s = c.pending;
  c.pending = null;
  result.handled = true;
  if (target === user) return;
  finishSpell(user, s, target);
});

export class Spellbook extends Item {
  override type = "/obj/item/spellbook";
  ownerCkey: string | null = null;
  override attackSelf(user: Mob) {
    const w = user instanceof Human ? (user.antags.get("wizard") as Wizard | undefined) : undefined;
    if (!w) {
      user.toChat("<span class='warning'>You glance at the book. It seems to be written in gibberish.</span>");
      return;
    }
    user.client?.openWindow({ id: "spellbook", kind: "spellbook", title: "Spell Book", width: 460, height: 520, data: bookData(w) });
  }
}
function bookData(w: Wizard) {
  return { points: w.points, spells: SPELLS.map((s) => ({ id: s.id, name: s.name, desc: s.desc, cost: s.cost, cooldown: s.cooldown, owned: w.spells.has(s.id) })) };
}
registerUI("spellbook", (p, action, params) => {
  const u = p.mob;
  const w = u instanceof Human ? (u.antags.get("wizard") as Wizard | undefined) : undefined;
  if (!w || action !== "learn") return;
  const s = SPELLS.find((x) => x.id === params.id);
  if (!s || w.spells.has(s.id) || w.points < s.cost) return;
  w.points -= s.cost;
  w.learn(s);
  p.updateWindow("spellbook", bookData(w));
});
registerUI("wizspell", (p, action, params) => {
  const u = p.mob;
  if (action !== "teleport" || !(u instanceof Human) || !u.antags.has("wizard")) return;
  const area = world.areas.get(String(params.area));
  const t = area?.turfs.filter((x) => !x.isBlocked());
  if (t?.length) {
    u.say("SCYAR NILA");
    u.forceMove(pick(t));
  }
});

registerType("/obj/effect/forcefield/wizard", WizardForcefield);
registerType("/obj/structure/trap", Trap);
registerType("/obj/item/spellbook", Spellbook);

registerMode("wizard", () => ({
  name: "wizard",
  publicName: "secret",
  minPlayers: 20,
  probability: 4,
  postSetup(crew: Player[]) {
    const p = shuffle(crew.filter((x) => x.prefs.beSpecial.includes("wizard") && !x.roleBans.has("wizard")))[0];
    if (!p) return;
    const spot = landmarks("/obj/effect/landmark/start/wizard")[0]?.getTurf() ?? landmarks("/obj/effect/landmark/wizard")[0]?.getTurf();
    if (!spot) return;
    const old = p.mob;
    const h = world.spawn<Human>("/mob/living/carbon/human", spot);
    h.realName = h.name = `${pick(namesFile("wizardfirst"))} ${pick(namesFile("wizardsecond"))}`;
    p.setMob(h);
    old?.qdel();
    equipOutfit(h, "/datum/outfit/wizard");
    const book = world.spawn<Spellbook>("/obj/item/spellbook", spot);
    h.putInHands(book);
    const w = new Wizard(h);
    w.onGain();
    w.greet();
    h.toChat("<span class='notice'>Use your spellbook to learn spells, then teleport to the station. Remember: you need your robe and hat to cast most spells.</span>");
  },
  announce() {
    world.broadcast("<b>The current game mode is - Wizard!</b><br><b>There is a <span class='danger'>SPACE WIZARD</span> on the station. You can't let him achieve his objective!</b>");
  },
}));

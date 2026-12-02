// The wizard federation sends its regards. Ported from modules/antagonists/wizard + modules/spells.
// Spellbook with the classics: fireball, magic missile, blink, teleport, smoke, disintegrate, knock,
// mutate, ethereal jaunt. EI NATH!
import { beam } from "../effects/beam";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob, MobAction } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { AntagDatum, Objective } from "./antag";
import { messageAdmins } from "../announce";
import { unlockGun } from "../combat/pins";
import { registerMode } from "../gamemodes/modes";
import { equipOutfit, landmarks } from "../jobs";
import { explosion } from "../explosion";
import { fireProjectile } from "../combat/weapons";
import { registerUI } from "../ui";
import { Airlock } from "../machinery/doors";
import { Closet } from "../objects/structures";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, shuffle } from "../util";
import { typeExists } from "../../engine/typetree";
import { Observer } from "../mobs/observer";
import { gainTraumaType } from "../medical/traumas";
import { namesFile } from "../strings";
import type { Player } from "../../net/player";
import { Stat, NODROP } from "../../engine/mob";
import { Trait } from "../../engine/traits";

export interface Spell {
  /** Granted by something else (the soulstone shards' Artificer); not for sale in the book */
  hidden?: boolean;
  /** clothes_req = FALSE: works without the robe */
  noRobes?: boolean;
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

/** Wild Shapeshift's forms */
const SHAPES: [string, string][] = [
  ["/mob/living/simple_animal/pet/dog/corgi", "Corgi"],
  ["/mob/living/simple_animal/hostile/carp/ranged/chaos", "Chaos Magicarp"],
  ["/mob/living/simple_animal/hostile/poison/giant_spider/hunter/viper", "Viper Spider"],
  ["/mob/living/simple_animal/hostile/construct/armored", "Juggernaut"],
  ["/mob/living/simple_animal/bot/ed209", "ED-209"],
];
/** infinite_guns: a magic rifle in your empty hand, again and again */
function summonGun(u: Human, path: string) {
  for (const h of [u.getActiveHeld(), u.getInactiveHeld()]) if (h?.isType(path)) { u.unequip(h, true); h.qdel(); }
  const gun = world.spawn<Item>(path, u.getTurf());
  if (!u.putInHands(gun)) gun.qdel();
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
    cast(u) {
      u.playSound("sound/magic/ethereal_enter.ogg", 50, true);
      u.invisibility = 60; u.density = false; u.traits.add(Trait.Jaunting);
      u.addTimer(() => { u.invisibility = 0; u.density = true; u.traits.delete(Trait.Jaunting); u.playSound("sound/magic/ethereal_exit.ogg", 50, true); }, 50);
    } },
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
          beam(from, next, `lightning${rand(1, 12)}`, "icons/effects/beam.dmi", 5);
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
  { id: "rodform", name: "Rod Form", desc: "Take on the form of an immovable rod, destroying everything in your path.", cost: 2, cooldown: 25, icon: "immrod", invocation: "CLANG!",
    cast(u) {
      // Fly straight ahead as the rod for thirteen tiles, smashing through everything but the caster
      const dir = u.dir || 1;
      u.traits.add(Trait.Godmode);
      u.invisibility = 60;
      u.density = false;
      for (let i = 1; i <= 13; i++) {
        u.addTimer(() => {
          const next = u.getTurf()?.getStep(dir);
          if (!next) return;
          for (const c of [...next.contents]) if (c !== u) c.exAct(c instanceof Living ? 2 : 1);
          if (next.density && !next.isType("/turf/closed/indestructible")) next.changeTurf("/turf/open/floor/plating");
          u.forceMove(world.turfAt(next.x, next.y, next.z));
          u.playSound("sound/effects/bang.ogg", 50, true);
        }, i);
      }
      u.addTimer(() => {
        u.traits.delete(Trait.Godmode);
        u.invisibility = 0;
        u.density = true;
      }, 15);
    } },
  { id: "fleshtostone", name: "Flesh to Stone", desc: "Charges your hand with the power to turn victims into inert statues for a long period of time.", cost: 2, cooldown: 60, icon: "statue", invocation: "STAUN EI!!", targeted: true,
    cast(u, t) {
      if (!(t instanceof Human) || t === u || !world.adjacent(u, t)) return u.toChat("<span class='warning'>You need to touch someone to turn them to stone!</span>");
      // A statue with them inside it for eight minutes. Break the statue, and they break with it
      const statue = world.spawn<Item & { petrified?: Human }>("/obj/structure/statue/petrified", t.getTurf());
      statue.name = `statue of ${t.name}`;
      statue.petrified = t;
      t.forceMove(statue);
      t.traits.add(Trait.Godmode);
      t.toChat("<span class='userdanger'>You have been turned to stone!</span>");
      u.visibleMessage(`<span class='danger'>${escapeHtml(t.name)} turns to stone!</span>`);
      statue.addTimer(() => {
        if (statue.destroyed || t.loc !== statue) return;
        t.traits.delete(Trait.Godmode);
        t.forceMove(statue.getTurf());
        t.toChat("<span class='notice'>You can move again!</span>");
        statue.qdel();
      }, 4800);
    } },
  { id: "tap", name: "Soul Tap", desc: "Fuel your spells using your own soul! Each use permanently lowers your maximum health, but resets every spell's cooldown.", cost: 3, cooldown: 1, icon: "soultap", invocation: "AT ANY COST!",
    cast(u) {
      u.maxHealth -= 20;
      u.updateHealth();
      u.toChat(u.maxHealth <= 0 ? "<span class='userdanger'>Your body feels like it's being torn apart!</span>" : "<span class='danger'>Your body feels drained and there is a burning pain in your chest.</span>");
      if (u.maxHealth <= 0) return u.dust();
      const c = casterOf(u);
      for (const k of [...c.spells.keys()]) c.spells.set(k, 0);
    } },
  { id: "shapeshift", name: "Wild Shapeshift", desc: "Take on the shape of another for a time to use their natural abilities. Cast again to return to your true form.", cost: 1, cooldown: 20, icon: "shapeshift", invocation: "RAC'WA NO!",
    cast(u) {
      u.client?.openWindow({ id: "picker:wizshift", kind: "picker", title: "Choose your form", width: 280, height: 240, data: { ui: "wizspell", action: "shapeshift", arg: "form", options: SHAPES.map(([p, n]) => ({ id: p, name: n })) } });
    } },
  { id: "arcane_barrage", name: "Arcane Barrage", desc: "Fire a torrent of arcane energy at your foes with this (powerful) spell. Each cast summons a single-use magic rifle into your hands.", cost: 3, cooldown: 30, icon: "arcane_barrage", invocation: "",
    cast(u) { summonGun(u, "/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage"); } },
  { id: "infinite_guns", name: "Lesser Summon Guns", desc: "Why reload when you have infinite guns? Summons an unending stream of bolt action rifles that deal little damage, but will knock targets down.", cost: 3, cooldown: 60, icon: "bolt_action", invocation: "",
    cast(u) { summonGun(u, "/obj/item/gun/ballistic/rifle/boltaction/enchanted"); } },
  { id: "artificer", hidden: true, noRobes: true, name: "Artificer", desc: "This spell conjures a construct which may be controlled by Shades.", cost: 0, cooldown: 60, icon: "artificer", invocation: "",
    cast(u) {
      const t = u.getTurf();
      if (!t) return;
      world.spawn("/obj/structure/constructshell", t);
      u.playSound("sound/magic/summonitems_generic.ogg", 50, true);
    } },
  { id: "lichdom", name: "Bind Soul", desc: "A dark necromantic pact that can forever bind your soul to an item of your choosing, turning you into an immortal Lich.", cost: 2, cooldown: 1, icon: "skeleton", invocation: "NECREM IMORTIUM!",
    cast(u) {
      const held = u.getActiveHeld();
      if (!held) return u.toChat("<span class='warning'>You must hold an item you wish to make your phylactery!</span>");
      if ((u as Human & { phylactery?: Item }).phylactery) return u.toChat("<span class='warning'>Your soul is already bound!</span>");
      (u as Human & { phylactery?: Item }).phylactery = held;
      held.name = `ensouled ${held.name}`;
      held.desc = "A shard of your soul burns within, binding you to it.";
      held.color = "#003300";
      u.toChat(`<span class='userdanger'>With a hideous feeling of emptiness you watch in horrified fascination as skin sloughs off bone! Blood boils, nerves disintegrate, eyes boil in their sockets! As your organs crumble to dust in your fleshless chest you come to terms with your choice. You're a lich!</span>`);
      world.events.emit("setSpecies", u, "skeleton");
    } },
];

/** Who knows which spells. Wizards, scroll readers and the odd spell implant all go through here */
interface Caster {
  spells: Map<string, number>; // id -> ready at (ms)
  pending: Spell | null;
  /** spells that work without the robe (implants, some scrolls) */
  robeless: Set<string>;
  /** Improved Casting: each level shaves a quarter off every cooldown, up to four */
  spellLevel: number;
}
const casters = new WeakMap<Human, Caster>();
export function casterOf(h: Human): Caster {
  let c = casters.get(h);
  if (!c) casters.set(h, (c = { spells: new Map(), pending: null, robeless: new Set(), spellLevel: 0 }));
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
  if (!c.robeless.has(s.id) && !s.noRobes && !(u.slots.wear_suit?.isType("/obj/item/clothing/suit/wizrobe") || u.slots.wear_suit?.isType("/obj/item/clothing/suit/space/hardsuit/wizard") || u.slots.wear_suit?.isType("/obj/item/clothing/suit/space/hardsuit/shielded/wizard")) && s.id !== "blink") {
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
  const c = casterOf(u);
  c.spells.set(s.id, Date.now() + s.cooldown * 1000 * Math.max(0, 1 - c.spellLevel / 4));
  log(LogCategory.Attack, `${u.ckey} cast ${s.name}${target ? ` at ${target.name}` : ""}`);
}

export class Wizard extends AntagDatum {
  override id = "wizard";
  override name = "Wizard";
  override roleColor = "#7b2cbf";
  points = 10;
  /** Rituals already cast, and how many times (Summon Events stacks) */
  rituals = new Set<string>();
  ritualCounts = new Map<string, number>();
  /** How many of each limited artefact have been bought (blood bottles, battlemage armour) */
  itemCounts = new Map<string, number>();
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
// ---- the spellbook's artefacts and rituals (spellbook.dm item and summon entries) ----
interface BookItem { id: string; name: string; desc: string; cost: number; path: string; also?: string[]; limit?: number; onBuy?(u: Human, w: Wizard): void }
const BOOK_ITEMS: BookItem[] = [
  { id: "staffchange", name: "Staff of Change", desc: "An artefact that spits bolts of coruscating energy which cause the target's very form to reshape itself.", cost: 2, path: "/obj/item/gun/magic/staff/change" },
  { id: "staffanimation", name: "Staff of Animation", desc: "An arcane staff capable of shooting bolts of eldritch energy which cause inanimate objects to come to life. This magic doesn't affect machines.", cost: 2, path: "/obj/item/gun/magic/staff/animate" },
  { id: "staffchaos", name: "Staff of Chaos", desc: "A caprious tool that can fire all sorts of magic without any rhyme or reason. Using it on people you care about is not recommended.", cost: 2, path: "/obj/item/gun/magic/staff/chaos" },
  { id: "spellblade", name: "Spellblade", desc: "A sword capable of firing blasts of energy which rip targets limb from limb.", cost: 2, path: "/obj/item/gun/magic/staff/spellblade" },
  { id: "staffdoor", name: "Staff of Door Creation", desc: "A particular staff that can mold solid walls into ornate doors. Useful for getting around in the absence of other transportation. Does not work on glass.", cost: 1, path: "/obj/item/gun/magic/staff/door" },
  { id: "staffhealing", name: "Staff of Healing", desc: "An altruistic staff that can heal the lame and raise the dead.", cost: 1, path: "/obj/item/gun/magic/staff/healing" },
  { id: "lockerstaff", name: "Staff of the Locker", desc: "A staff that shoots lockers. It eats anyone it hits on its way, leaving a welded locker with your victims behind.", cost: 2, path: "/obj/item/gun/magic/staff/locker" },
  { id: "scryingorb", name: "Scrying Orb", desc: "An incandescent orb of crackling energy. Using it will allow you to release your ghost while alive, allowing you to spy upon the station and talk to the deceased. In addition, buying it will permanently grant you X-ray vision.", cost: 2, path: "/obj/item/scrying" },
  { id: "necrostone", name: "A Necromantic Stone", desc: "A Necromantic stone is able to resurrect three dead individuals as skeletal thralls for you to command.", cost: 2, path: "/obj/item/necromantic_stone" },
  { id: "wands", name: "Wand Assortment", desc: "A collection of wands that allow for a wide variety of utility. Wands have a limited number of charges, so be conservative with their use. Comes in a handy belt.", cost: 2, path: "/obj/item/storage/belt/wands", also: ["/obj/item/gun/magic/wand/death", "/obj/item/gun/magic/wand/resurrection", "/obj/item/gun/magic/wand/polymorph", "/obj/item/gun/magic/wand/teleport", "/obj/item/gun/magic/wand/door", "/obj/item/gun/magic/wand/fireball"] },
  { id: "armor", name: "Mastercrafted Armor Set", desc: "An artefact suit of armor that allows you to cast spells while providing more protection against attacks and the void of space.", cost: 2, path: "/obj/item/clothing/suit/space/hardsuit/wizard", also: ["/obj/item/clothing/shoes/sandal/magic", "/obj/item/clothing/gloves/combat/wizard"] },
  { id: "soulstones", name: "Six Soul Stone Shards and the spell Artificer", desc: "Soul Stone Shards are ancient tools capable of capturing and harnessing the spirits of the dead and dying. The spell Artificer allows you to create arcane machines for the captured souls to pilot.", cost: 2, path: "/obj/item/storage/belt/soulstone/full", onBuy: (u) => grantSpell(u, "artificer", true) },
  { id: "contract", name: "Contract of Apprenticeship", desc: "A magical contract binding an apprentice wizard to your service, using it will summon them to your side.", cost: 2, path: "/obj/item/antag_spawner/contract" },
  { id: "guardian", name: "Guardian Deck", desc: "A deck of guardian tarot cards, capable of binding a personal guardian to your body. There are multiple types of guardian available, but all of them will transfer some amount of damage to you. It would be wise to avoid buying these with anything capable of causing you to swap bodies with others.", cost: 2, path: "/obj/item/guardiancreator/choose/wizard", also: ["/obj/item/paper/guides/antag/guardian/wizard"] },
  { id: "bloodbottle", name: "Bottle of Blood", desc: "A bottle of magically infused blood, the smell of which will attract extradimensional beings when broken. Be careful though, the kinds of creatures summoned by blood magic are indiscriminate in their killing, and you yourself may become a victim.", cost: 2, path: "/obj/item/antag_spawner/slaughter_demon", limit: 3 },
  { id: "hugbottle", name: "Bottle of Tickles", desc: "A bottle of magically infused fun, the smell of which will attract adorable extradimensional beings when broken. These beings are similar to slaughter demons, but they do not permamently kill their victims, instead putting them in an extradimensional hugspace, to be released on the demon's death. Chaotic, but not ultimately damaging. The crew's reaction to the other hand could be very destructive.", cost: 1, path: "/obj/item/antag_spawner/slaughter_demon/laughter", limit: 3 },
  { id: "mjolnir", name: "Mjolnir", desc: "A mighty hammer on loan from Thor, God of Thunder. It crackles with barely contained power.", cost: 2, path: "/obj/item/twohanded/mjollnir" },
  { id: "singularity_hammer", name: "Singularity Hammer", desc: "A hammer that creates an intensely powerful field of gravity where it strikes, pulling everything nearby to the point of impact.", cost: 2, path: "/obj/item/twohanded/singularityhammer" },
  { id: "battlemage", name: "Battlemage Armour", desc: "An ensorceled suit of armour, protected by a powerful shield. The shield can completely negate sixteen attacks before being permanently depleted.", cost: 2, path: "/obj/item/clothing/suit/space/hardsuit/shielded/wizard", limit: 1 },
  { id: "battlemage_charge", name: "Battlemage Armour Charges", desc: "A powerful defensive rune, it will grant eight additional charges to a suit of battlemage armour.", cost: 1, path: "/obj/item/wizard_armour_charge" },
  { id: "warpwhistle", name: "Warp Whistle", desc: "A strange whistle that will transport you to a distant safe place on the station. There is a window of vulnerability at the beginning of every use.", cost: 1, path: "/obj/item/warpwhistle" },
];
interface Ritual { id: string; name: string; desc: string; cost: number; repeatable?: boolean; cast(u: Human, w: Wizard): boolean }
const RITUALS: Ritual[] = [
  { id: "ghosts", name: "Summon Ghosts", desc: "Spook the crew out by making them see dead people. Be warned, ghosts are capricious and occasionally vindicative, and some will use their incredibly minor abilities to frustrate you.", cost: 0, cast(u) {
    world.events.emit("summonGhosts");
    u.toChat("<span class='notice'>You have cast summon ghosts!</span>");
    u.playSound("sound/effects/ghost2.ogg", 50, true);
    return true;
  } },
  { id: "guns", name: "Summon Guns", desc: "Nothing could possibly go wrong with arming a crew of lunatics just itching for an excuse to kill you. There is a good chance that they will shoot each other first.", cost: 2, cast(u) {
    rightAndWrong("guns", u);
    u.toChat("<span class='notice'>You have cast summon guns!</span>");
    return true;
  } },
  { id: "magic", name: "Summon Magic", desc: "Share the wonders of magic with the crew and show them why they aren't to be trusted with it at the same time.", cost: 2, cast(u) {
    rightAndWrong("magic", u);
    u.toChat("<span class='notice'>You have cast summon magic!</span>");
    return true;
  } },
  { id: "events", name: "Summon Events", desc: "Give Murphy's law a little push and replace all events with special wizard ones that will confound and confuse everyone. Multiple castings increase the rate of these events.", cost: 2, repeatable: true, cast(u) {
    world.events.emit("summonEvents");
    u.playSound("sound/magic/castsummon.ogg", 50, true);
    u.toChat("<span class='notice'>You have cast summon events.</span>");
    return true;
  } },
  { id: "madness", name: "Curse of Madness", desc: "Curses the station, warping the minds of everyone inside, causing lasting traumas. Warning: this spell can affect you if not cast from a safe distance.", cost: 4, cast(u) {
    u.client?.openWindow({ id: "madness", kind: "textinput", title: "Whispers of Madness", width: 340, height: 160, data: { ui: "spellbook_madness", action: "curse", arg: "text", prompt: "Whisper a secret truth to drive your victims to madness.", maxLength: 200 } });
    return false; // Paid for when the whisper is chosen
  } },
];
// GLOB.summoned_guns, summoned_magic, summoned_special_magic and summoned_magic_objectives (rightandwrong.dm)
const SUMMONED_GUNS = ["/obj/item/gun/energy/disabler", "/obj/item/gun/energy/e_gun", "/obj/item/gun/energy/e_gun/advtaser", "/obj/item/gun/energy/laser", "/obj/item/gun/ballistic/revolver", "/obj/item/gun/ballistic/revolver/detective", "/obj/item/gun/ballistic/automatic/pistol/deagle/camo", "/obj/item/gun/ballistic/automatic/gyropistol", "/obj/item/gun/energy/pulse", "/obj/item/gun/ballistic/automatic/pistol/suppressed", "/obj/item/gun/ballistic/shotgun/doublebarrel", "/obj/item/gun/ballistic/shotgun", "/obj/item/gun/ballistic/shotgun/automatic/combat", "/obj/item/gun/ballistic/automatic/ar", "/obj/item/gun/ballistic/revolver/mateba", "/obj/item/gun/ballistic/rifle/boltaction", "/obj/item/pneumatic_cannon/speargun", "/obj/item/gun/ballistic/automatic/mini_uzi", "/obj/item/gun/energy/lasercannon", "/obj/item/gun/energy/kinetic_accelerator/crossbow/large", "/obj/item/gun/energy/e_gun/nuclear", "/obj/item/gun/ballistic/automatic/proto", "/obj/item/gun/ballistic/automatic/c20r", "/obj/item/gun/ballistic/automatic/l6_saw", "/obj/item/gun/ballistic/automatic/m90", "/obj/item/gun/energy/alien", "/obj/item/gun/energy/e_gun/dragnet", "/obj/item/gun/energy/e_gun/turret", "/obj/item/gun/energy/pulse/carbine", "/obj/item/gun/energy/decloner", "/obj/item/gun/energy/mindflayer", "/obj/item/gun/energy/kinetic_accelerator", "/obj/item/gun/energy/plasmacutter/adv", "/obj/item/gun/energy/wormhole_projector", "/obj/item/gun/ballistic/automatic/wt550", "/obj/item/gun/ballistic/shotgun/bulldog", "/obj/item/gun/ballistic/revolver/grenadelauncher", "/obj/item/gun/ballistic/revolver/golden", "/obj/item/gun/ballistic/automatic/sniper_rifle", "/obj/item/gun/ballistic/rocketlauncher", "/obj/item/gun/medbeam", "/obj/item/gun/energy/laser/scatter", "/obj/item/gun/energy/gravity_gun"];
const SUMMONED_MAGIC = ["/obj/item/book/granter/spell/fireball", "/obj/item/book/granter/spell/smoke", "/obj/item/book/granter/spell/blind", "/obj/item/book/granter/spell/mindswap", "/obj/item/book/granter/spell/forcewall", "/obj/item/book/granter/spell/knock", "/obj/item/book/granter/spell/barnyard", "/obj/item/book/granter/spell/charge", "/obj/item/book/granter/spell/summonitem", "/obj/item/gun/magic/wand", "/obj/item/gun/magic/wand/death", "/obj/item/gun/magic/wand/resurrection", "/obj/item/gun/magic/wand/polymorph", "/obj/item/gun/magic/wand/teleport", "/obj/item/gun/magic/wand/door", "/obj/item/gun/magic/wand/fireball", "/obj/item/gun/magic/staff/healing", "/obj/item/gun/magic/staff/door", "/obj/item/scrying", "/obj/item/voodoo", "/obj/item/warpwhistle", "/obj/item/clothing/suit/space/hardsuit/shielded/wizard", "/obj/item/immortality_talisman", "/obj/item/melee/ghost_sword"];
const SUMMONED_SPECIAL_MAGIC = ["/obj/item/gun/magic/staff/change", "/obj/item/gun/magic/staff/animate", "/obj/item/storage/belt/wands/full", "/obj/item/antag_spawner/contract", "/obj/item/gun/magic/staff/chaos", "/obj/item/necromantic_stone", "/obj/item/blood_contract"];
export const SUMMONED_MAGIC_OBJECTIVES = ["/obj/item/antag_spawner/contract", "/obj/item/blood_contract", "/obj/item/clothing/suit/space/hardsuit/shielded/wizard", "/obj/item/gun/magic", "/obj/item/immortality_talisman", "/obj/item/melee/ghost_sword", "/obj/item/necromantic_stone", "/obj/item/scrying", "/obj/item/spellbook", "/obj/item/storage/belt/wands/full", "/obj/item/voodoo", "/obj/item/warpwhistle"];
/** SPECIALIST_MAGIC_PROB */
const SPECIALIST_MAGIC_PROB = 2;
/** GLOB.summon_guns_triggered / summon_magic_triggered: the chance each recipient turns survivalist */
const survivorChance = { guns: 0, magic: 0 };

/** steal_five_of_type: hold five guns (or five magical artefacts, unused spellbooks counting) */
class StealFiveObjective extends Objective {
  explanation: string;
  constructor(owner: AntagDatum, private kind: "guns" | "magic") {
    super(owner);
    this.explanation = kind === "guns" ? "Steal at least five guns!" : "Steal at least five magical artefacts!";
  }
  check() {
    const b = this.owner.body;
    if (!b || b.stat === Stat.Dead) return false;
    let n = 0;
    for (const i of b.allItems()) {
      if (this.kind === "guns") {
        if (i.isType("/obj/item/gun")) n++;
      } else if (i.isType("/obj/item/book/granter/spell")) {
        const g = i as Item & { used?: boolean; oneuse?: boolean };
        if (!g.used || !g.oneuse) n++;
      } else if (SUMMONED_MAGIC_OBJECTIVES.some((t) => i.isType(t))) n++;
    }
    return n >= 5;
  }
}
class SurvivalistSurvive extends Objective {
  explanation = "Stay alive until the end.";
  check() {
    return !!this.owner.body && this.owner.body.stat !== Stat.Dead;
  }
}
/** /datum/antagonist/survivalist/guns and /magic (the Amateur Magician) */
export class Survivalist extends AntagDatum {
  override id = "survivalist";
  override name = "Survivalist";
  constructor(body: Human, public kind: "guns" | "magic") {
    super(body);
    if (kind === "magic") this.name = "Amateur Magician";
  }
  override onGain() {
    this.objectives.push(new StealFiveObjective(this, this.kind), new SurvivalistSurvive(this));
    super.onGain();
  }
  override greet() {
    const b = this.body;
    if (!b) return;
    b.toChat(`<B>You are the survivalist!${this.kind === "guns" ? "Your own safety matters above all else, and the only way to ensure your safety is to stockpile weapons! Grab as many guns as possible, by any means necessary. Kill anyone who gets in your way." : "Grow your newfound talent! Grab as many magical artefacts as possible, by any means necessary. Kill anyone who gets in your way."}</B>`);
    this.objectives.forEach((o, i) => b.toChat(`<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanation)}`));
    if (this.kind === "magic") b.toChat("<span class='notice'>As a wonderful magician, you should remember that spellbooks don't mean anything if they are used up.</span>");
    this.greeted = true;
  }
}

/** rightandwrong(): a gun or a bit of magic for every player on the station or nearby (wizards excepted); some of
 * them decide the only way to be safe is to collect more */
export function rightAndWrong(kind: "guns" | "magic", user: Mob | null, survivorProbability = 10) {
  if (user) {
    user.toChat(`<span class='warning'>You summoned ${kind}!</span>`);
    messageAdmins(`${escapeHtml(user.ckey ?? user.name)} summoned ${kind}!`);
  }
  log(LogCategory.Game, `${user?.ckey ?? "?"} summoned ${kind}`);
  survivorChance[kind] = survivorProbability;
  for (const p of world.players) {
    const h = p.mob;
    if (!(h instanceof Human) || h.stat === Stat.Dead || !h.client) continue;
    if (world.levelsWithTrait("away").some((l) => l.z === h.z)) continue;
    if (h.antags.has("wizard") || (h.antags.get("survivalist") as Survivalist | undefined)?.kind === kind) continue;
    if (prob(survivorChance[kind]) && !h.antags.size) {
      const s = new Survivalist(h, kind);
      s.onGain();
      s.greet();
      log(LogCategory.Attack, `${h.ckey} was made into a survivalist, and trusts no one!`);
    }
    let path = kind === "guns" ? pick(SUMMONED_GUNS) : pick(SUMMONED_MAGIC);
    let lucky = false;
    if (kind === "magic" && prob(SPECIALIST_MAGIC_PROB)) {
      path = pick(SUMMONED_SPECIAL_MAGIC);
      lucky = true;
    }
    if (!typeExists(path)) continue;
    const it = world.spawn<Item>(path, h.getTurf());
    if (kind === "guns" && it.isType("/obj/item/gun")) unlockGun(it);
    h.playSound(kind === "guns" ? "sound/magic/summon_guns.ogg" : "sound/magic/summon_magic.ogg", 50, true);
    const inHand = h.putInHands(it);
    h.toChat(`<span class='warning'>A ${escapeHtml(it.name)} appears ${inHand ? "in your hand" : "at your feet"}!</span>`);
    if (lucky) h.toChat("<span class='notice'>You feel incredibly lucky.</span>");
  }
}
/** curse_of_madness(): everyone on the station hears the secret, and their minds shatter */
export function curseOfMadness(user: Mob | null, message: string) {
  log(LogCategory.Game, `${user?.ckey ?? "?"} sent a curse of madness: ${message}`);
  for (const p of world.players) {
    const h = p.mob;
    if (!(h instanceof Human) || h.stat === Stat.Dead || h.z !== world.stationZ) continue;
    if (h.traits.has(Trait.AntiMagic)) {
      h.toChat("<span class='notice'>You have a strange feeling for a moment, but then it passes.</span>");
      continue;
    }
    h.client?.sendSound({ file: "sound/magic/curse", volume: 40 });
    h.toChat(`<span class='reallybig hypnophrase'>${escapeHtml(message)}</span>`);
    h.toChat("<span class='warning'>Your mind shatters!</span>");
    const r = rand(1, 10);
    if (r <= 3) {
      gainTraumaType(h, "/datum/brain_trauma/mild", 3);
      gainTraumaType(h, "/datum/brain_trauma/mild", 3);
    } else if (r <= 6) gainTraumaType(h, "/datum/brain_trauma/severe", 3);
    else if (r <= 8) gainTraumaType(h, "/datum/brain_trauma/magic", 3);
    else gainTraumaType(h, "/datum/brain_trauma/special", 3);
  }
  for (const p of world.players) if (p.mob instanceof Observer) p.toChat(`A <span class='name'>Curse of Madness</span> has stricken the station, shattering their minds with the awful secret: "<span class='big hypnophrase'>${escapeHtml(message)}</span>"`);
}

function bookData(w: Wizard) {
  return {
    points: w.points,
    spells: SPELLS.filter((s) => !s.hidden).map((s) => ({ id: s.id, name: s.name, desc: s.desc, cost: s.cost, cooldown: s.cooldown, owned: w.spells.has(s.id) })),
    items: BOOK_ITEMS.filter((i) => typeExists(i.path)).map((i) => ({ id: i.id, name: i.name, desc: i.desc, cost: i.cost, soldOut: !!i.limit && (w.itemCounts.get(i.id) ?? 0) >= i.limit })),
    rituals: RITUALS.map((r) => ({ id: r.id, name: r.name, desc: r.desc, cost: r.cost, active: w.rituals.has(r.id) && !r.repeatable, times: w.ritualCounts.get(r.id) ?? 0 })),
  };
}
registerUI("spellbook_madness", (p, _action, params) => {
  const u = p.mob;
  const w = u instanceof Human ? (u.antags.get("wizard") as Wizard | undefined) : undefined;
  const text = String(params.text ?? "").trim().slice(0, 200);
  if (!w || !text || w.rituals.has("madness") || w.points < 4) return;
  w.points -= 4;
  w.rituals.add("madness");
  u!.toChat(`<span class='warning'>You sent a curse of madness with the message "${escapeHtml(text)}"!</span>`);
  curseOfMadness(u!, text);
  u!.toChat("<span class='notice'>You have cast the curse of insanity!</span>");
  u!.playSound("sound/magic/mandswap.ogg", 50, true);
});
registerUI("spellbook", (p, action, params) => {
  const u = p.mob;
  const w = u instanceof Human ? (u.antags.get("wizard") as Wizard | undefined) : undefined;
  if (!w || !(u instanceof Human)) return;
  if (action === "buy") {
    const it = BOOK_ITEMS.find((x) => x.id === params.id);
    if (!it || w.points < it.cost || !typeExists(it.path)) return;
    if (it.limit && (w.itemCounts.get(it.id) ?? 0) >= it.limit) return u.toChat("<span class='warning'>There are no more of those left in the book!</span>");
    w.points -= it.cost;
    w.itemCounts.set(it.id, (w.itemCounts.get(it.id) ?? 0) + 1);
    const t = u.getTurf();
    const main = world.spawn<Item>(it.path, t);
    // The wand belt comes full, the armour with its boots and gloves
    for (const extra of it.also ?? []) if (typeExists(extra)) world.spawn(extra, it.id === "wands" ? main : t);
    // The scrying orb comes with permanent X-ray vision (the X-ray mutation)
    if (it.id === "scryingorb" && u instanceof Living) {
      u.traits.add("xray_vision" as never);
      u.updateSight();
    }
    it.onBuy?.(u, w);
    log(LogCategory.Game, `${u.ckey} bought ${it.name} from their spellbook`);
    p.updateWindow("spellbook", bookData(w));
    return;
  }
  if (action === "cast") {
    const r = RITUALS.find((x) => x.id === params.id);
    if (!r || w.points < r.cost || (w.rituals.has(r.id) && !r.repeatable)) return;
    if (r.cast(u, w)) {
      w.points -= r.cost;
      w.rituals.add(r.id);
      w.ritualCounts.set(r.id, (w.ritualCounts.get(r.id) ?? 0) + 1);
    }
    p.updateWindow("spellbook", bookData(w));
    return;
  }
  if (action !== "learn") return;
  const s = SPELLS.find((x) => x.id === params.id);
  if (!s || w.spells.has(s.id) || w.points < s.cost) return;
  w.points -= s.cost;
  w.learn(s);
  p.updateWindow("spellbook", bookData(w));
});
/** lichdom.dm phylactery: three minutes after the lich dies, a new skeletal body rises where the phylactery is,
 * paralysed longer with every resurrection, while the old corpse falls apart */
world.events.on("mobDeath", (m: Atom) => {
  if (!(m instanceof Human)) return;
  const phylactery = (m as Human & { phylactery?: Item }).phylactery;
  if (!phylactery || phylactery.destroyed) return;
  const ckey = m.ckey;
  const name = m.realName;
  const rises = ((m as Human & { resurrections?: number }).resurrections ?? 0);
  setTimeout(() => {
    if (phylactery.destroyed) return;
    const at = phylactery.getTurf();
    if (!at) return;
    const player = [...world.players].find((pl) => pl.ckey === ckey);
    if (player?.mob instanceof Human && player.mob.stat !== Stat.Dead && player.mob !== m) return;
    const lich = world.spawn<Human>("/mob/living/carbon/human", at);
    lich.realName = lich.name = name;
    world.events.emit("setSpecies", lich, "skeleton");
    for (const [path, slot] of [["/obj/item/clothing/shoes/sandal/magic", "shoes"], ["/obj/item/clothing/under/color/black", "w_uniform"], ["/obj/item/clothing/suit/wizrobe/black", "wear_suit"], ["/obj/item/clothing/head/wizard/black", "head"]] as const) {
      lich.equipToSlot(world.spawn<Item>(path, lich), slot, true);
    }
    (lich as Human & { phylactery?: Item; resurrections?: number }).phylactery = phylactery;
    (lich as Human & { resurrections?: number }).resurrections = rises + 1;
    const wiz = m.antags.get("wizard") as AntagDatum | undefined;
    if (wiz) {
      m.antags.delete("wizard");
      lich.antags.set("wizard", wiz);
      wiz.body = lich;
    }
    player?.setMob(lich);
    lich.toChat("<span class='warning'>Your bones clatter and shudder as you are pulled back into this world!</span>");
    lich.paralyze(200 + 200 * rises);
    if (!m.destroyed && m.loc) {
      m.visibleMessage(`<span class='warning'>Suddenly ${escapeHtml(m.name)}'s corpse falls to pieces! You see a strange energy rise from the remains, and speed off!</span>`);
      m.dust();
    }
  }, 1800 * 100);
});

/** Wild Shapeshift: the caster rides inside the form; the form dying takes them with it */
function shapeshift(u: Human, form: string) {
  if (!SHAPES.some(([p]) => p === form)) return;
  shapeshiftInto(u, form);
}
/** Become a creature, riding inside it until you turn back or it dies (Wild Shapeshift, the slime form) */
export function shapeshiftInto(u: Human, form: string) {
  const shape = world.spawn<Living>(form, u.getTurf());
  const player = [...world.players].find((pl) => pl.mob === u);
  u.forceMove(shape);
  player?.setMob(shape);
  shape.name = `${shape.name} (${u.realName})`;
  shape.visibleMessage(`<span class='danger'>${escapeHtml(u.name)} transforms into ${escapeHtml(shape.name)}!</span>`);
  shape.actions.push({ id: "unshift", name: "Return to your true form", icon: "icons/mob/actions/actions_spells.dmi", state: "shapeshift", bg: "bg_spell", use: () => unshift(shape, u) });
  const onDeath = (m: Atom) => {
    if (m !== shape) return;
    world.events.off?.("mobDeath", onDeath);
    unshift(shape, u);
    u.death();
  };
  world.events.on("mobDeath", onDeath);
}
function unshift(shape: Living, u: Human) {
  if (shape.destroyed || u.loc !== shape) return;
  const player = [...world.players].find((pl) => pl.mob === shape);
  u.forceMove(shape.getTurf());
  player?.setMob(u);
  shape.visibleMessage(`<span class='notice'>${escapeHtml(shape.name)} turns back into ${escapeHtml(u.name)}!</span>`);
  shape.qdel();
}

registerUI("wizspell", (p, action, params) => {
  const u = p.mob;
  if (action === "shapeshift" && u instanceof Human && u.antags.has("wizard")) return shapeshift(u, String(params.form));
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

// mind.make_Wizard() (the Die of Fate's 20): the wizard role, robes and spellbook, off to the wizard's den
world.events.on("makeWizard", (h: Human) => {
  if (h.antags.has("wizard")) return;
  const spot = landmarks("/obj/effect/landmark/start/wizard")[0]?.getTurf() ?? landmarks("/obj/effect/landmark/wizard")[0]?.getTurf();
  if (spot) h.forceMove(spot);
  for (const i of h.allItems()) {
    h.unequip(i, true);
    i.qdel();
  }
  equipOutfit(h, "/datum/outfit/wizard");
  h.putInHands(world.spawn<Spellbook>("/obj/item/spellbook", h.getTurf()));
  const w = new Wizard(h);
  w.onGain();
  w.greet();
});

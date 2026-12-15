// Anomalous crystals, the colossus's loot (megafauna/colossus.dm). Each is woken by one way of being interacted with
// (touch, speech, heat, a bullet, an energy shot, a bomb, being walked into, a weapon or magic) and then does its
// one strange thing: dress you as a clown, re-theme the area, fire a colossus bolt, raise the dead as shadowpeople,
// let ghosts become healing lightgeists, refresh an item, or let you possess a small animal.
import { BulletAct } from "../../engine/atom";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob, Stat } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { subtypesOf } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { Closet } from "../objects/structures";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { HostileAnimal, SimpleAnimal } from "../mobs/simple";
import { Observer, notifyGhosts } from "../mobs/observer";
import { equipOutfit } from "../jobs";
import { fireProjectile, type Projectile } from "../combat/weapons";
import { transferMind } from "../mobs/observer";
import { type Spell, TargetedSpell, registerSpell, createSpell, mindAddSpell, mindRemoveSpell } from "../spells/spell";
import { SSobj } from "../../controllers/subsystems";
import { registerUI } from "../ui";
import { pick, prob } from "../util";

const METHODS = ["touch", "speech", "heat", "bullet", "energy", "bomb", "bumping", "weapon", "magic"];

export class AnomalousCrystal extends Machinery {
  override type = "/obj/machinery/anomalous_crystal";
  observerDesc = "Anomalous crystals have descriptions that only observers can see. But this one hasn't been changed from the default.";
  activationMethod: string | null = null;
  possibleMethods = [...METHODS];
  activationDamageType: string | null = null;
  lastUseTimer = 0;
  cooldownAdd = 30;
  affectedTargets: unknown[] = [];
  activationSound = "sound/effects/break_stone.ogg";
  override initialize() {
    super.initialize();
    if (!this.activationMethod) this.activationMethod = pick(this.possibleMethods);
    this.lightRange = 8;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (user instanceof Observer) l.push(this.observerDesc, `It is activated by ${this.activationMethod}.`);
    return l;
  }
  override attackHand(user: Mob) {
    this.activationReaction(user, "touch");
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    this.activationReaction(user, item.heat > 0 ? "heat" : "weapon");
    return super.attackBy(item, user);
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    if (P.isType("/obj/item/projectile/magic")) {
      this.activationReaction((P.firer instanceof Mob ? P.firer : null), "magic", P.damageType);
      return false;
    }
    this.activationReaction((P.firer instanceof Mob ? P.firer : null), P.flag, P.damageType);
    return r;
  }
  override bumpedBy(thing: Movable) {
    super.bumpedBy(thing);
    if (thing instanceof Mob) this.activationReaction(thing, "bumping");
  }
  override exAct() {
    this.activationReaction(null, "bomb");
  }
  /** ActivationReaction(): the right way, off cooldown */
  activationReaction(user: Mob | null, method: string, damtype?: string): boolean {
    if (world.time < this.lastUseTimer) return false;
    if (this.activationDamageType && this.activationDamageType !== damtype) return false;
    if (method !== this.activationMethod) return false;
    this.lastUseTimer = world.time + this.cooldownAdd;
    world.playSound(user ?? this, this.activationSound, 100, true);
    return true;
  }
}
// Hear(): anything living speaking nearby
world.events.on("hear", (speaker: Mob) => {
  if (!(speaker instanceof Living)) return;
  for (const c of world.instancesOf(AnomalousCrystal)) if (!c.destroyed && c.z === speaker.z && Math.max(Math.abs(c.x - speaker.x), Math.abs(c.y - speaker.y)) <= 7) c.activationReaction(speaker, "speech");
});

/** Strips and equips you as a clown. I apologize for nothing */
export class HonkCrystal extends AnomalousCrystal {
  override type = "/obj/machinery/anomalous_crystal/honk";
  override observerDesc = "This crystal strips and equips its targets as clowns.";
  override possibleMethods = ["bumping", "speech"];
  override activationSound = "sound/items/bikehorn.ogg";
  override activationReaction(user: Mob | null, method: string, damtype?: string) {
    if (!super.activationReaction(user, method, damtype) || !(user instanceof Human) || this.affectedTargets.includes(user)) return false;
    for (const i of [...Object.values(user.slots), ...user.held]) if (i) user.dropItem(i);
    equipOutfit(user, "/datum/outfit/job/clown", { jobTitle: "Clown" });
    this.affectedTargets.push(user);
    return true;
  }
}

const THEMES: Record<string, { floors?: string; walls?: string; chairs?: string; tables?: string; flora: string[]; chance: number }> = {
  // depressurises the place... and free cult metal, I guess
  lavaland: { floors: "/turf/open/floor/grass/snow/basalt", walls: "/turf/closed/wall/mineral/cult", flora: ["/mob/living/simple_animal/hostile/asteroid/goldgrub"], chance: 1 },
  // slow and cold; get the assistants to shovel your driveway
  winter: { floors: "/turf/open/floor/grass/snow", walls: "/turf/closed/wall/mineral/wood", chairs: "/obj/structure/chair/wood/normal", tables: "/obj/structure/table/glass", flora: ["/obj/structure/flora/grass/green", "/obj/structure/flora/grass/brown", "/obj/structure/flora/grass/both"], chance: 8 },
  // breathable air, monkeys, and bows and arrows
  jungle: { floors: "/turf/open/floor/grass", walls: "/turf/closed/wall/mineral/sandstone", chairs: "/obj/structure/chair/wood", tables: "/obj/structure/table/wood", flora: ["/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/ausbushes/fernybush", "/obj/structure/flora/ausbushes/leafybush", "/obj/structure/flora/ausbushes/grassybush", "/obj/structure/flora/ausbushes/sunnybush", "/obj/structure/flora/tree/palm", "/mob/living/carbon/monkey"], chance: 20 },
  // alien alloy for cargo and research, and it repairs atmos
  "ayy lmao": { floors: "/turf/open/floor/plating/abductor", walls: "/turf/closed/wall/mineral/abductor", chairs: "/obj/structure/bed/abductor", tables: "/obj/structure/table/abductor", flora: [], chance: 8 },
};
/** Warps the area you're in to look like a new one */
export class ThemeWarpCrystal extends AnomalousCrystal {
  override type = "/obj/machinery/anomalous_crystal/theme_warp";
  override activationMethod: string | null = "touch";
  override cooldownAdd = 200;
  terrainTheme = "winter";
  override initialize() {
    super.initialize();
    this.terrainTheme = pick(Object.keys(THEMES));
    this.observerDesc = `This crystal changes the area around it to match the theme of "${this.terrainTheme}".`;
  }
  override activationReaction(user: Mob | null, method: string, damtype?: string) {
    if (!super.activationReaction(user, method, damtype)) return false;
    const area = this.getTurf()?.area;
    if (!area || (area as { outdoors?: boolean }).outdoors || this.affectedTargets.includes(area)) return true;
    const th = THEMES[this.terrainTheme];
    for (const t of [...area.turfs]) {
      if ((t.isType("/turf/open/space") || t.isType("/turf/open/floor")) && th.floors) {
        const o = t.changeTurf(th.floors);
        if (th.flora.length && prob(th.chance) && !o.density && !o.contents.some((c) => c.density)) world.spawn(pick(th.flora), o);
        continue;
      }
      if (t.isType("/turf/closed/wall") && th.walls) {
        t.changeTurf(th.walls);
        continue;
      }
      for (const s of [...t.contents]) {
        if (s.isType("/obj/structure/chair") && th.chairs) {
          const c = world.spawn(th.chairs, t);
          c.dir = s.dir;
          (s as Movable).qdel();
        } else if (s.isType("/obj/structure/table") && th.tables) world.spawn(th.tables, t);
      }
    }
    this.affectedTargets.push(area);
    return true;
  }
}

/** Fires a colossus bolt the way it faces */
export class EmitterCrystal extends AnomalousCrystal {
  override type = "/obj/machinery/anomalous_crystal/emitter";
  override activationMethod: string | null = "touch";
  override cooldownAdd = 50;
  generatedProjectile = "/obj/item/projectile/colossus";
  override initialize() {
    super.initialize();
    this.observerDesc = "This crystal generates a colossus bolt when activated.";
  }
  override activationReaction(user: Mob | null, method: string, damtype?: string) {
    if (!super.activationReaction(user, method, damtype)) return false;
    const t = this.getTurf();
    if (!t) return true;
    const d = [1, 4, 8].includes(this.dir) ? this.dir : 2;
    const [dx, dy] = d === 1 ? [0, 20] : d === 4 ? [20, 0] : d === 8 ? [-20, 0] : [0, -20];
    const target = world.turfAt(t.x + dx, t.y + dy, t.z) ?? t.getStep(d) ?? t;
    fireProjectile(this.generatedProjectile, t, target, null);
    return true;
  }
}

/** Revives the dead nearby as shadowpeople who can't be cloned, so the crystal is their only way back up */
export class DarkRepriseCrystal extends AnomalousCrystal {
  override type = "/obj/machinery/anomalous_crystal/dark_reprise";
  override activationMethod: string | null = "touch";
  override activationSound = "sound/hallucinations/growl1.ogg";
  override observerDesc = "When activated, this crystal revives anyone nearby, but turns them into Shadowpeople and makes them unclonable, making the crystal their only hope of getting up again.";
  override activationReaction(user: Mob | null, method: string, damtype?: string) {
    if (!super.activationReaction(user, method, damtype)) return false;
    const here = this.getTurf();
    if (!here) return true;
    for (const t of world.turfsInRange(here, 1)) {
      world.spawn("/obj/effect/temp_visual/cult/sparks", t);
      for (const h of [...t.contents]) {
        if (!(h instanceof Human) || h.stat !== Stat.Dead) continue;
        h.setSpecies("shadow");
        h.revive(true);
        h.traits.add(Trait.BadDna);
        // grab_ghost(): back into the body
        const ghost = [...world.mobs].find((m): m is Observer => m instanceof Observer && m.body === h && !!m.client);
        if (ghost) ghost.reenterCorpse();
      }
    }
    return true;
  }
}

/** Lets ghosts become lightgeists, fragile creatures that can only heal a little */
export class HelpersCrystal extends AnomalousCrystal {
  override type = "/obj/machinery/anomalous_crystal/helpers";
  override activationMethod: string | null = "touch";
  override activationSound = "sound/effects/ghost2.ogg";
  override observerDesc = "This crystal allows ghosts to turn into a fragile creature that can heal people.";
  readyToDeploy = false;
  override activationReaction(user: Mob | null, method: string, damtype?: string) {
    if (!super.activationReaction(user, method, damtype) || this.readyToDeploy) return false;
    this.readyToDeploy = true;
    notifyGhosts(`An anomalous crystal has been activated in ${this.getTurf()?.area.name ?? "somewhere"}! This crystal can always be used by ghosts hereafter.`, { sound: "sound/effects/ghost2.ogg", source: this, action: "attack" });
    return true;
  }
  override attackGhost(user: Mob) {
    if (!this.readyToDeploy || !(user instanceof Observer)) return false;
    user.client?.openWindow({ id: `picker:lightgeist${this.id}`, kind: "picker", title: "Become a Lightgeist? (Warning, You can no longer be cloned!)", width: 300, height: 160, data: { ui: "lightgeist", action: "join", arg: "choice", extra: { crystal: this.id }, options: [{ id: "Yes", name: "Yes" }, { id: "No", name: "No" }] } });
    return true;
  }
  becomeHelper(ghost: Observer) {
    if (this.destroyed || !ghost.client) return;
    const g = world.spawn<Mob>("/mob/living/simple_animal/hostile/lightgeist", this.getTurf());
    ghost.client.setMob(g);
    ghost.qdel();
  }
}
registerUI("lightgeist", (p, _action, params) => {
  const c = world.get(Number(params.crystal));
  if (c instanceof HelpersCrystal && p.mob instanceof Observer && params.choice === "Yes") c.becomeHelper(p.mob);
});
/** The lightgeist: mends whoever it touches */
export class Lightgeist extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/lightgeist";
  healPower = 5;
  override unarmedAttack(target: Atom, proximity: boolean) {
    super.unarmedAttack(target, proximity);
    if (target instanceof Living && target !== this && target.stat !== Stat.Dead) {
      target.adjustBruteLoss(-this.healPower);
      target.adjustFireLoss(-this.healPower);
      const t = target.getTurf();
      if (t) world.spawn("/obj/effect/temp_visual/heal", t).color = "#80F5FF";
    }
  }
}

const REFRESH_BANNED = ["/obj/item/storage", "/obj/item/implant", "/obj/item/implanter", "/obj/item/disk/nuclear", "/obj/item/projectile", "/obj/item/spellbook"];
/** Deletes and recreates an item in front of it, "refreshing" it */
export class RefresherCrystal extends AnomalousCrystal {
  override type = "/obj/machinery/anomalous_crystal/refresher";
  override activationMethod: string | null = "touch";
  override cooldownAdd = 50;
  override activationSound = "sound/magic/timeparadox2.ogg";
  override observerDesc = 'This crystal "refreshes" items that it affects, rendering them as new.';
  override activationReaction(user: Mob | null, method: string, damtype?: string) {
    if (!super.activationReaction(user, method, damtype)) return false;
    const t = this.getTurf()?.getStep(this.dir || 2);
    if (!t) return true;
    world.spawn("/obj/effect/temp_visual/emp/pulse", t);
    const items = t.contents.filter((i): i is Item => i instanceof Item && !REFRESH_BANNED.some((b) => i.isType(b)));
    if (items.length) {
      const chosen = pick(items);
      world.spawn(chosen.type, t);
      chosen.qdel();
    }
    return true;
  }
}

/** Lets you take over a small animal nearby until you leave it (which kills it); if it dies, so do you */
export class PossessorCrystal extends AnomalousCrystal {
  override type = "/obj/machinery/anomalous_crystal/possessor";
  override activationMethod: string | null = "touch";
  override observerDesc = "When activated, this crystal allows you to take over small animals, and then exit them at the possessors leisure. Exiting the animal kills it, and if you die while possessing the animal, you die as well.";
  override activationReaction(user: Mob | null, method: string, damtype?: string) {
    if (!super.activationReaction(user, method, damtype)) return false;
    if (!(user instanceof Human)) return true;
    const here = this.getTurf();
    let found = false;
    for (const t of here ? world.turfsInRange(here, 1) : []) {
      for (const a of t.contents) {
        if (!(a instanceof SimpleAnimal)) continue;
        if (a.meleeDamageUpper > 5 || a.mobSize >= 3 || a.userkey || a.stat) return true;
        const s = world.spawn<StasisCloset>("/obj/structure/closet/stasis", a);
        s.holderAnimal = a;
        s.take(user);
        found = true;
        break;
      }
      if (found) break;
    }
    // just in case there aren't any animals around: a terrible option to possess if you feel like it
    if (!found && here) world.spawn("/mob/living/simple_animal/cockroach", here.getStep(this.dir || 2));
    return true;
  }
}

/** The quantum entanglement stasis warp field: holds the possessor's body inside the possessed animal */
export class StasisCloset extends Closet {
  override type = "/obj/structure/closet/stasis";
  holderAnimal: SimpleAnimal | null = null;
  override initialize() {
    super.initialize();
    if (this.loc instanceof SimpleAnimal) this.holderAnimal = this.loc;
    SSobj.processing.add(this);
  }
  /** Entered(): the body goes still and quiet, and the player moves into the animal */
  take(l: Living) {
    l.forceMove(this);
    l.traits.add(Trait.Mute);
    l.traits.add(Trait.Godmode);
    const a = this.holderAnimal;
    if (a) {
      l.notransform = true;
      if (transferMind(l, a)) mindAddSpell(a, createSpell(EXIT_POSSESSION));
      possessing.set(a, this);
    }
  }
  process() {
    if (this.destroyed) return SSobj.processing.delete(this);
    if (this.holderAnimal && this.holderAnimal.stat === Stat.Dead) {
      this.dumpContents(true);
      this.holderAnimal.gib();
    }
  }
  /** dump_contents(): back into the body, which dies unless leaving was voluntary */
  override dumpContents(kill = true) {
    SSobj.processing.delete(this);
    const a = this.holderAnimal;
    for (const l of [...this.contents]) {
      if (!(l instanceof Living)) continue;
      l.traits.delete(Trait.Mute);
      l.traits.delete(Trait.Godmode);
      l.notransform = false;
      l.forceMove(this.getTurf());
      if (a) {
        transferMind(a, l);
        mindRemoveSpell(l, EXIT_POSSESSION);
        possessing.delete(a);
      }
      if (kill || !(this.loc instanceof SimpleAnimal)) l.death();
    }
  }
  override empAct() {}
  override exAct() {}
}
const possessing = new Map<Mob, StasisCloset>();
const EXIT_POSSESSION = "/obj/effect/proc_holder/spell/targeted/exit_possession";

/** Exit Possession: leave the animal (which blows up) and go back to your own body */
export class ExitPossessionSpell extends TargetedSpell {
  override type = EXIT_POSSESSION;
  override name = "Exit Possession";
  override desc = "Exits the body you are possessing.";
  override chargeMax = 60;
  override clothesReq = false;
  override invocationType: Spell["invocationType"] = "none";
  override maxTargets = 1;
  override range = -1;
  override includeUser = true;
  override selectionType: Spell["selectionType"] = "view";
  override actionIcon = "icons/mob/actions/actions_spells";
  override actionIconState = "exit_possession";
  override sound = null;
  override cast(_targets: Atom[], user: Mob | null) {
    if (!user || !user.loc?.isType("/turf/open/floor")) return;
    for (const i of [...user.contents]) {
      if (!(i instanceof StasisCloset)) continue;
      i.dumpContents(false);
      i.qdel();
      break;
    }
    (user as Living).gib();
    // target_mind.RemoveSpell() happened in dump_contents(), with the mind back in its own body
  }
}
registerSpell(EXIT_POSSESSION, ExitPossessionSpell as unknown as new () => Spell);

registerType("/obj/machinery/anomalous_crystal", AnomalousCrystal);
registerType("/obj/machinery/anomalous_crystal/honk", HonkCrystal);
registerType("/obj/machinery/anomalous_crystal/theme_warp", ThemeWarpCrystal);
registerType("/obj/machinery/anomalous_crystal/emitter", EmitterCrystal);
registerType("/obj/machinery/anomalous_crystal/dark_reprise", DarkRepriseCrystal);
registerType("/obj/machinery/anomalous_crystal/helpers", HelpersCrystal);
registerType("/obj/machinery/anomalous_crystal/refresher", RefresherCrystal);
registerType("/obj/machinery/anomalous_crystal/possessor", PossessorCrystal);
registerType("/obj/structure/closet/stasis", StasisCloset);
registerType("/mob/living/simple_animal/hostile/lightgeist", Lightgeist);

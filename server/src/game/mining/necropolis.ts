// Monster nests and the necropolis (game/objects/structures/spawner.dm, datums/components/spawner.dm,
// objects/structures/lavaland/necropolis_tendril.dm, modules/mining/lavaland/necropolis_chests.dm chests).
// A spawner puts out one of its mobs every so often (thirty seconds by default) until it has its maximum alive; its
// mobs share its faction and don't attack it. A necropolis tendril clears the rock around it, glows like lava and
// gives off an eerie GPS signal; destroying it leaves a necropolis chest and a collapsing tendril that turns the
// ground around it into a chasm five seconds later. Necropolis chests hold one item from their table, and the
// megafauna chests hold their boss's loot (with a trophy if a kinetic crusher did the killing).
// The loot items themselves are ported with the rest of lavaland's equipment.
import type { ArmorType } from "../../engine/obj";
import { world } from "../../engine/world";
import { escapeHtml, BulletAct } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { typeExists, subtypesOf } from "../../engine/typetree";
import type { Mob } from "../../engine/mob";
import { Item, type AttackType } from "../../engine/item";
import { SSobj } from "../../controllers/subsystems";
import { Observer, notifyGhosts, getObserverDefaultInvisibility } from "../mobs/observer";
import type { AnimalAttacker } from "../../engine/obj";
import { Trait } from "../../engine/traits";
import { Structure } from "../objects/structures";
import { Effect } from "../effects/effects";
import { Crate } from "../objects/crates";
import { Living } from "../mobs/living";
import { Subsystem, Master } from "../../controllers/master";
import { addGpsComponent, removeGpsComponent } from "../components/gps";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";
import type { Projectile } from "../combat/weapons";

const e = escapeHtml;
const typeList = (v: unknown): string[] => (Array.isArray(v) ? v : v ? [v] : []).map((x) => (typeof x === "string" ? x : (x as { $type?: string })?.$type)).filter((p): p is string => !!p && typeExists(p));
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
/** LIGHT_COLOR_LAVA */
const LIGHT_COLOR_LAVA = "#C48A18";

// ---- spawner.dm and the spawner component ----

type NestedMob = Living & { nest?: SpawnerComponent | null };

/** /datum/component/spawner: puts out mobs from its parent every so often, up to a number */
export class SpawnerComponent {
  spawnedMobs: Living[] = [];
  spawnDelay = 0;
  destroyed = false;

  constructor(
    readonly parent: Atom,
    public mobTypes: string[],
    /** spawn_time: milliseconds between spawns */
    public spawnTime: number,
    public faction: string[],
    public spawnText: string,
    public maxMobs: number,
  ) {
    SSspawners.spawners.add(this);
  }

  /** stop_spawning(): its mobs are no longer its own */
  stopSpawning() {
    SSspawners.spawners.delete(this);
    this.destroyed = true;
    for (const L of this.spawnedMobs as NestedMob[]) if (L.nest === this) L.nest = null;
    this.spawnedMobs = [];
  }

  /** try_spawn_mob() */
  trySpawnMob(): boolean {
    const P = this.parent;
    // Mobs that died or were deleted leave the count
    this.spawnedMobs = this.spawnedMobs.filter((m) => !m.destroyed && m.stat !== Stat.Dead);
    if (this.spawnedMobs.length >= this.maxMobs) return false;
    if (this.spawnDelay > world.time) return false;
    this.spawnDelay = world.time + this.spawnTime;
    if (!this.mobTypes.length || !P.loc) return false;
    const L = world.spawn<NestedMob>(pick(this.mobTypes), P.loc);
    this.spawnedMobs.push(L);
    L.nest = this;
    (L as Living & { faction?: string[] }).faction = this.faction;
    P.visibleMessage(`<span class='danger'>${e(L.name)} ${this.spawnText} ${e(P.name)}.</span>`);
    return true;
  }
}

/** /obj/structure/spawner: a nest that keeps putting out monsters */
export class Spawner extends Structure {
  override type = "/obj/structure/spawner";
  override anchored = true;
  override density = true;
  override maxIntegrity = 100;
  maxMobs = 5;
  /** spawn_time: milliseconds between spawns */
  spawnTime = 30000;
  mobTypes: unknown = ["/mob/living/simple_animal/hostile/carp"];
  spawnText = "emerges from";
  faction: unknown = ["hostile"];
  spawner: SpawnerComponent | null = null;

  override initialize() {
    super.initialize();
    this.spawner = new SpawnerComponent(this, typeList(this.mobTypes), this.spawnTime, strList(this.faction), this.spawnText, this.maxMobs);
  }
  override destroy() {
    this.spawner?.stopSpawning();
    this.spawner = null;
    super.destroy();
  }
  /** attack_animal(): its own kind leaves it alone (unless a player is in control) */
  override attackAnimal(M: AnimalAttacker): boolean {
    const mine = strList(this.faction);
    if (((M as AnimalAttacker & { faction?: string[] }).faction ?? []).some((f) => mine.includes(f)) && !M.client) return false;
    return super.attackAnimal(M);
  }
}

/** SSprocessing for the spawner components */
class SpawnerSubsystem extends Subsystem {
  name = "Spawners";
  override wait = 1000;
  spawners = new Set<SpawnerComponent>();
  fire() {
    for (const S of this.spawners) {
      if (S.destroyed) this.spawners.delete(S);
      else S.trySpawnMob();
    }
  }
}
export const SSspawners = Master.add(new SpawnerSubsystem());

// ---- necropolis_tendril.dm ----

/** GLOB.tendrils */
export const tendrils = new Set<Tendril>();

/** /obj/structure/spawner/lavaland: a necropolis tendril */
export class Tendril extends Spawner {
  override type = "/obj/structure/spawner/lavaland";
  override faction: unknown = ["mining"];
  override maxMobs = 3;
  override maxIntegrity = 250;

  override initialize() {
    super.initialize();
    // emitted_light: the tendril glows like lava
    this.lightColor = LIGHT_COLOR_LAVA;
    this.lightRange = 4;
    this.lightPower = 2.5;
    // The rock around it is cleared
    const T = this.getTurf();
    if (T) for (const F of [T, ...world.neighbours(T, true)]) if (F.isType("/turf/closed/mineral")) F.scrapeAway();
    addGpsComponent(this, "Eerie Signal");
    tendrils.add(this);
  }
  /** deconstruct(): it collapses, and a chest falls free */
  override deconstruct(_disassembled = true) {
    world.spawn("/obj/effect/collapse", this.loc);
    world.spawn("/obj/structure/closet/crate/necropolis/tendril", this.loc);
    this.qdel();
  }
  override objDestruction(_damageFlag: ArmorType | null) {
    this.deconstruct(false);
  }
  override destroy() {
    tendrils.delete(this);
    removeGpsComponent(this);
    const T = this.getTurf();
    if (T) log(LogCategory.Game, `a necropolis tendril was destroyed at ${T.x},${T.y},${T.z}`);
    super.destroy();
  }
}

/** /obj/effect/collapse: the tendril's last five seconds before the ground gives way */
export class Collapse extends Effect {
  override type = "/obj/effect/collapse";
  override anchored = true;
  override density = true;
  override initialize() {
    super.initialize();
    this.lightColor = LIGHT_COLOR_LAVA;
    this.lightRange = 4;
    this.lightPower = 2.5;
    this.visibleMessage("<span class='boldannounce'>The tendril writhes in fury as the earth around it begins to crack and break apart! Get back!</span>");
    this.visibleMessage("<span class='warning'>Something falls free of the tendril!</span>");
    this.playSound("sound/effects/tendril_destroyed.ogg", 200, false, 50);
    this.addTimer(() => this.collapse(), 5000);
  }
  /** collapse(): cameras shake, and everything open within two tiles becomes a lavaland chasm */
  collapse() {
    const T = this.getTurf();
    if (!T) return;
    for (const M of world.mobsInView(T, 7)) M.client?.sendFx({ kind: "shake", duration: 1500 } as never);
    this.playSound("sound/effects/explosionfar.ogg", 200, true);
    this.visibleMessage("<span class='boldannounce'>The tendril falls inward, the ground around it widening into a yawning chasm!</span>");
    for (const t of world.turfsInRange(T, 2)) if (!t.density) t.terraformTurf("/turf/open/chasm/lavaland", "/turf/open/chasm/lavaland");
    this.qdel();
  }
}

// ---- necropolis_chests.dm: the chests ----

/** /obj/structure/closet/crate/necropolis */
export class NecropolisChest extends Crate {
  override type = "/obj/structure/closet/crate/necropolis";
  /** PopulateContents(): each kind of chest fills from its own table */
  override populateContents() {
    const spawn = (...paths: string[]) => {
      for (const p of paths) if (typeExists(p)) world.spawn(p, this);
    };
    if (this.isType("/obj/structure/closet/crate/necropolis/tendril")) {
      switch (rand(1, 28)) {
        case 1: spawn("/obj/item/shared_storage/red"); break;
        case 2: spawn("/obj/item/clothing/suit/space/hardsuit/cult"); break;
        case 3: spawn("/obj/item/soulstone/anybody"); break;
        case 4: spawn("/obj/item/katana/cursed"); break;
        case 5: spawn("/obj/item/clothing/glasses/godeye"); break;
        case 6: spawn("/obj/item/reagent_containers/glass/bottle/potion/flight"); break;
        case 7: spawn("/obj/item/pickaxe/diamond"); break;
        case 8: spawn(prob(50) ? "/obj/item/disk/design_disk/modkit_disc/resonator_blast" : "/obj/item/disk/design_disk/modkit_disc/rapid_repeater"); break;
        case 9: spawn("/obj/item/rod_of_asclepius"); break;
        case 10: spawn("/obj/item/organ/heart/cursed/wizard"); break;
        case 11: spawn("/obj/item/ship_in_a_bottle"); break;
        case 12: spawn("/obj/item/clothing/suit/space/hardsuit/ert/paranormal/beserker"); break;
        case 13: spawn("/obj/item/jacobs_ladder"); break;
        case 14: spawn("/obj/item/nullrod/scythe/talking"); break;
        case 15: spawn("/obj/item/nullrod/armblade"); break;
        case 16: spawn("/obj/item/guardiancreator"); break;
        case 17: spawn(prob(50) ? "/obj/item/disk/design_disk/modkit_disc/mob_and_turf_aoe" : "/obj/item/disk/design_disk/modkit_disc/bounty"); break;
        case 18: spawn("/obj/item/warp_cube/red"); break;
        case 19: spawn("/obj/item/wisp_lantern"); break;
        case 20: spawn("/obj/item/immortality_talisman"); break;
        case 21: spawn("/obj/item/gun/magic/hook"); break;
        case 22: spawn("/obj/item/voodoo"); break;
        case 23: spawn("/obj/item/grenade/clusterbuster/inferno"); break;
        case 24: spawn("/obj/item/reagent_containers/food/drinks/bottle/holywater/hell", "/obj/item/clothing/suit/space/hardsuit/ert/paranormal/inquisitor"); break;
        case 25: spawn("/obj/item/book/granter/spell/summonitem"); break;
        case 26: spawn("/obj/item/book_of_babel"); break;
        case 27: spawn("/obj/item/borg/upgrade/modkit/lifesteal", "/obj/item/bedsheet/cult"); break;
        case 28: spawn("/obj/item/clothing/neck/necklace/memento_mori"); break;
      }
      return;
    }
    if (this.isType("/obj/structure/closet/crate/necropolis/dragon")) {
      switch (rand(1, 4)) {
        case 1: spawn("/obj/item/melee/ghost_sword"); break;
        case 2: spawn("/obj/item/lava_staff"); break;
        case 3: spawn("/obj/item/book/granter/spell/sacredflame", "/obj/item/gun/magic/wand/fireball"); break;
        case 4: spawn("/obj/item/dragons_blood"); break;
      }
      if (this.isType("/obj/structure/closet/crate/necropolis/dragon/crusher")) spawn("/obj/item/crusher_trophy/tail_spike");
      return;
    }
    if (this.isType("/obj/structure/closet/crate/necropolis/bubblegum")) {
      spawn("/obj/item/clothing/suit/space/hostile_environment", "/obj/item/clothing/head/helmet/space/hostile_environment");
      switch (rand(1, 3)) {
        case 1: spawn("/obj/item/mayhem"); break;
        case 2: spawn("/obj/item/blood_contract"); break;
        case 3: spawn("/obj/item/gun/magic/staff/spellblade"); break;
      }
      if (this.isType("/obj/structure/closet/crate/necropolis/bubblegum/crusher")) spawn("/obj/item/crusher_trophy/demon_claws");
      return;
    }
    if (this.isType("/obj/structure/closet/crate/necropolis/colossus")) {
      const choices = subtypesOf("/obj/machinery/anomalous_crystal").filter((p) => p !== "/obj/machinery/anomalous_crystal");
      if (choices.length) spawn(pick(choices));
      spawn("/obj/item/organ/vocal_cords/colossus");
      if (this.isType("/obj/structure/closet/crate/necropolis/colossus/crusher")) spawn("/obj/item/crusher_trophy/blaster_tubes");
      return;
    }
    if (this.isType("/obj/structure/closet/crate/necropolis/puzzle")) {
      switch (rand(1, 3)) {
        case 1: spawn("/obj/item/soulstone/anybody"); break;
        case 2: spawn("/obj/item/wisp_lantern"); break;
        case 3: spawn("/obj/item/prisoncube"); break;
      }
    }
  }
  /** colossus/bullet_act(): the colossus's own bolts go straight through its chest */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (this.isType("/obj/structure/closet/crate/necropolis/colossus") && P.isType("/obj/item/projectile/colossus")) return BulletAct.ForcePierce;
    return super.bulletAct(P, defZone);
  }
}

// ---- necropolis_chests.dm: the immortality talisman ----

/** /obj/item/immortality_talisman: steps out of reality for ten seconds, once a minute */
export class ImmortalityTalisman extends Item {
  override type = "/obj/item/immortality_talisman";
  cooldown = 0;
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    user.addAction({ id: `immortality_${this.id}`, name: "Immortality", icon: this.icon, state: this.iconState, use: (m) => this.attackSelf(m) });
  }
  override dropped(user: Mob) {
    user.removeAction(`immortality_${this.id}`);
    super.dropped(user);
  }
  override attackSelf(user: Mob) {
    if (this.cooldown < world.time) {
      SSblackbox.recordFeedback(FeedbackType.Amount, "immortality_talisman_uses", 1);
      this.cooldown = world.time + 60000;
      const hole = world.spawn<ImmortalityHole>("/obj/effect/immortality_talisman", user.getTurf());
      hole.vanish(user);
    } else user.toChat(`<span class='warning'>${e(this.name)} is not ready yet!</span>`);
  }
}

/** /obj/effect/immortality_talisman: the hole someone leaves in reality while they're out of it */
export class ImmortalityHole extends Effect {
  override type = "/obj/effect/immortality_talisman";
  vanishDescription = "vanishes from reality";
  canDestroy = true;
  vanish(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(user.name)} ${this.vanishDescription}, leaving a hole in ${pTheir(user)} place!</span>`);
    this.desc = `It's shaped an awful lot like ${e(user.name)}.`;
    this.dir = user.dir;
    user.forceMove(this);
    (user as Mob & { notransform?: boolean }).notransform = true;
    if (user instanceof Living) user.traits.add(Trait.Godmode, "immortality_talisman");
    this.canDestroy = false;
    this.addTimer(() => this.unvanish(user), 10000);
  }
  unvanish(user: Mob) {
    if (user instanceof Living) user.traits.delete(Trait.Godmode);
    (user as Mob & { notransform?: boolean }).notransform = false;
    user.forceMove(this.getTurf());
    user.visibleMessage(`<span class='danger'>${e(user.name)} pops back into reality!</span>`);
    this.canDestroy = true;
    this.qdel();
  }
  override attackBy() {
    return true;
  }
  override exAct() {}
  /** Destroy(): QDEL_HINT_LETMELIVE while someone is inside */
  override qdel() {
    if (!this.canDestroy) return;
    super.qdel();
  }
}

/** The Void Magnet's pull: the same hole, but dragged into the void */
export class VoidHole extends ImmortalityHole {
  override type = "/obj/effect/immortality_talisman/void";
  override vanishDescription = "is dragged into the void";
}

function pTheir(m: Mob) {
  const g = (m as Mob & { gender?: string }).gender;
  return g === "male" ? "his" : g === "female" ? "her" : g === "plural" ? "their" : "its";
}

/** /obj/item/melee/ghost_sword: the spectral blade. Ghosts it calls on orbit it and show themselves; each lends it four
 *  force (to seventy-five) and five to its block chance */
export class GhostSword extends Item {
  summonCooldown = 0;
  spirits: Observer[] = [];

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }

  override destroy() {
    for (const G of this.spirits) G.setInvisibility(getObserverDefaultInvisibility());
    this.spirits = [];
    SSobj.processing.delete(this);
    super.destroy();
  }

  override attackSelf(user: Mob) {
    if (this.summonCooldown > world.time) return void user.toChat("<span class='warning'>You just recently called out for aid. You don't want to annoy the spirits!</span>");
    user.toChat("<span class='notice'>You call out for aid, attempting to summon spirits to your side.</span>");
    const help = `<a href='#' data-action='ui' data-ui='ghost' data-act='follow' data-id='${this.id}'>(Click to help)</a>`;
    notifyGhosts(`${escapeHtml(user.name)} is raising ${pTheir(user)} ${escapeHtml(this.name)}, calling for your help!`, { enterLink: help, source: user, action: "orbit", ignoreKey: "spectral_blade" });
    this.summonCooldown = world.time + 60000;
  }

  process() {
    this.ghostCheck();
  }

  /** ghost_check(): every ghost orbiting anything here comes to orbit the blade; those orbiting it are shown, those
   *  who left are hidden again. Returns how many there are */
  ghostCheck(): number {
    const T = this.getTurf();
    if (!T) return 0;
    const here = new Set(T.getAllContents());
    const ghosts = [...world.mobs].filter((m): m is Observer => m instanceof Observer);
    // transfer_observers_to()
    for (const G of ghosts) if (G.orbiting && G.orbiting !== this && here.has(G.orbiting)) G.orbit(this);
    const current = ghosts.filter((G) => G.orbiting === this);
    for (const G of current) G.setInvisibility(0);
    for (const G of this.spirits) if (!current.includes(G)) G.setInvisibility(getObserverDefaultInvisibility());
    this.spirits = current;
    return current.length;
  }

  override attack(target: Mob, user: Mob) {
    this.force = 0;
    const ghostCounter = this.ghostCheck();
    this.force = Math.max(0, Math.min(ghostCounter * 4, 75));
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} strikes with the force of ${ghostCounter} vengeful spirits!</span>`);
    return super.attack(target, user);
  }

  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    const ghostCounter = this.ghostCheck();
    finalBlockChance += Math.max(0, Math.min(ghostCounter * 5, 75));
    owner.visibleMessage(`<span class='danger'>${escapeHtml(owner.name)} is protected by a ring of ${ghostCounter} ghosts!</span>`);
    return super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType);
  }
}

registerType("/obj/item/melee/ghost_sword", GhostSword);
registerType("/obj/item/immortality_talisman", ImmortalityTalisman);
registerType("/obj/effect/immortality_talisman", ImmortalityHole);
registerType("/obj/effect/immortality_talisman/void", VoidHole);
registerType("/obj/structure/spawner", Spawner);
registerType("/obj/structure/spawner/lavaland", Tendril);
registerType("/obj/effect/collapse", Collapse);
registerType("/obj/structure/closet/crate/necropolis", NecropolisChest);

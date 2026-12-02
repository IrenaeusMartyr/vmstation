// Monster nests and the necropolis (game/objects/structures/spawner.dm, datums/components/spawner.dm,
// objects/structures/lavaland/necropolis_tendril.dm, modules/mining/lavaland/necropolis_chests.dm chests).
// A spawner puts out one of its mobs every so often (thirty seconds by default) until it has its maximum alive; its
// mobs share its faction and don't attack it. A necropolis tendril clears the rock around it, glows like lava and
// gives off an eerie GPS signal; destroying it leaves a necropolis chest and a collapsing tendril that turns the
// ground around it into a chasm five seconds later. Necropolis chests hold one item from their table, and the
// megafauna chests hold their boss's loot (with a trophy if a kinetic crusher did the killing).
// The loot items themselves are ported with the rest of lavaland's equipment.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { typeExists, initial, subtypesOf } from "../../engine/typetree";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { Structure } from "../objects/structures";
import { Effect } from "../effects/effects";
import { Crate } from "../cargo/cargo";
import { Living } from "../mobs/living";
import { Subsystem, Master } from "../../controllers/master";
import { addGpsComponent, removeGpsComponent } from "../items/gear";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";

const e = escapeHtml;
const typeList = (v: unknown): string[] => (Array.isArray(v) ? v : v ? [v] : []).map((x) => (typeof x === "string" ? x : (x as { $type?: string })?.$type)).filter((p): p is string => !!p && typeExists(p));
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
/** LIGHT_COLOR_LAVA */
const LIGHT_COLOR_LAVA = "#C48A18";

// ---- spawner.dm and the spawner component ----

/** /obj/structure/spawner: a nest that keeps putting out monsters */
export class Spawner extends Structure {
  override type = "/obj/structure/spawner";
  override anchored = true;
  override density = true;
  override maxIntegrity = 100;
  maxMobs = 5;
  /** spawn_time: deciseconds between spawns */
  spawnTime = 300;
  mobTypes: unknown = ["/mob/living/simple_animal/hostile/carp"];
  spawnText = "emerges from";
  faction: unknown = ["hostile"];
  // The spawner component's state
  spawnedMobs: Living[] = [];
  spawnDelay = 0;

  override initialize() {
    super.initialize();
    SSspawners.spawners.add(this);
  }
  override destroy() {
    // stop_spawning(): its mobs are no longer its own
    SSspawners.spawners.delete(this);
    for (const L of this.spawnedMobs) if ((L as Living & { nest?: unknown }).nest === this) (L as Living & { nest?: unknown }).nest = null;
    this.spawnedMobs = [];
    super.destroy();
  }
  /** attack_animal(): its own kind leaves it alone (unless a player is in control) */
  attackAnimal(M: Living): boolean {
    const mine = strList(this.faction);
    if (((M as Living & { faction?: string[] }).faction ?? []).some((f) => mine.includes(f)) && !M.client) return true;
    return false;
  }
  /** try_spawn_mob() */
  trySpawnMob(): boolean {
    // Mobs that died or were deleted leave the count
    this.spawnedMobs = this.spawnedMobs.filter((m) => !m.destroyed && m.stat !== Stat.Dead);
    if (this.spawnedMobs.length >= this.maxMobs) return false;
    if (this.spawnDelay > world.time) return false;
    this.spawnDelay = world.time + this.spawnTime;
    const types = typeList(this.mobTypes);
    if (!types.length || !this.loc) return false;
    const L = world.spawn<Living>(pick(types), this.loc);
    this.spawnedMobs.push(L);
    (L as Living & { nest?: unknown }).nest = this;
    (L as Living & { faction?: string[] }).faction = [...strList(this.faction)];
    this.visibleMessage(`<span class='danger'>${e(L.name)} ${this.spawnText} ${e(this.name)}.</span>`);
    return true;
  }
}

/** SSprocessing for the spawner components */
class SpawnerSubsystem extends Subsystem {
  name = "Spawners";
  override wait = 10;
  spawners = new Set<Spawner>();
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
  override objDestruction(_damageType: string) {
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
    this.addTimer(() => this.collapse(), 50);
  }
  /** collapse(): cameras shake, and everything open within two tiles becomes a lavaland chasm */
  collapse() {
    const T = this.getTurf();
    if (!T) return;
    for (const M of world.mobsInView(T, 7)) M.client?.sendFx({ kind: "shake", duration: 1500 } as never);
    this.playSound("sound/effects/explosionfar.ogg", 200, true);
    this.visibleMessage("<span class='boldannounce'>The tendril falls inward, the ground around it widening into a yawning chasm!</span>");
    for (const t of world.turfsInRange(T, 2)) if (!t.density) world.changeTurf(t, "/turf/open/chasm/lavaland");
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
  bulletPierces(P: Atom) {
    return this.isType("/obj/structure/closet/crate/necropolis/colossus") && P.isType("/obj/item/projectile/colossus");
  }
}

// Mobs drop their loot list when they die (megafauna chests, goliath plates...)
world.events.on("mobDeath", (m: Atom) => {
  if (!(m instanceof Living) || !m.isType("/mob/living/simple_animal")) return;
  // Mobs that pick their own loot at death (the legion megafauna) drop it themselves
  if ((m as Living & { customLoot?: boolean }).customLoot) return;
  // Megafauna a kinetic crusher did most of the work on drop their crusher loot (a trophy with the chest) instead
  const crusherKill = m.isType("/mob/living/simple_animal/hostile/megafauna") && ((m as Living & { crusherDamageTotal?: number }).crusherDamageTotal ?? 0) >= m.maxHealth * 0.6 && ((initial<unknown[]>(m.type, "crusherLoot") ?? []).length ?? 0) > 0;
  const loot = initial<unknown>(m.type, crusherKill ? "crusherLoot" : "loot");
  const t = m.getTurf();
  if (!loot || !t) return;
  const entries: [string, number][] = Array.isArray(loot) ? loot.map((x) => [(x as { $type?: string })?.$type ?? String(x), 1]) : Object.entries(loot as Record<string, number>);
  for (const [path, n] of entries) if (typeExists(path)) for (let i = 0; i < Math.max(1, Number(n) || 1); i++) world.spawn(path, t);
});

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
      this.cooldown = world.time + 600;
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
    this.addTimer(() => this.unvanish(user), 100);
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

registerType("/obj/item/immortality_talisman", ImmortalityTalisman);
registerType("/obj/effect/immortality_talisman", ImmortalityHole);
registerType("/obj/effect/immortality_talisman/void", VoidHole);
registerType("/obj/structure/spawner", Spawner);
registerType("/obj/structure/spawner/lavaland", Tendril);
registerType("/obj/effect/collapse", Collapse);
registerType("/obj/structure/closet/crate/necropolis", NecropolisChest);

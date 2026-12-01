// Lavaland's loot: necropolis tendrils, their chests, and megafauna drops. Ported (simplified) from
// modules/mining/lavaland/necropolis_chests.dm + objects/structures/lavaland/necropolis_tendril.dm.
// The original cave generator scattered tendrils + megafauna across lavaland at roundstart, populateLavaland does that
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { typeExists, initial } from "../../engine/typetree";
import { Structure } from "../objects/structures";
import { Crate } from "../cargo/cargo";
import { Living } from "../mobs/living";
import { Subsystem, Master } from "../../controllers/master";
import { log, LogCategory } from "../../log";
import { pick, shuffle } from "../util";

/** The tendril chest loot table (necropolis_chests.dm, the big switch(rand(1,22))) */
const TENDRIL_LOOT = [
  "/obj/item/shared_storage/red", "/obj/item/clothing/glasses/godeye", "/obj/item/pickaxe/diamond", "/obj/item/rod_of_asclepius",
  "/obj/item/organ/heart/cursed/wizard", "/obj/item/ship_in_a_bottle", "/obj/item/clothing/suit/space/hardsuit/cult", "/obj/item/jacobs_ladder",
  "/obj/item/warp_cube/red", "/obj/item/wisp_lantern", "/obj/item/immortality_talisman", "/obj/item/gun/magic/hook", "/obj/item/voodoo",
  "/obj/item/grenade/clusterbuster/inferno", "/obj/item/reagent_containers/food/drinks/bottle/holywater/hell",
  "/obj/item/clothing/suit/space/hardsuit/ert/paranormal/inquisitor", "/obj/item/clothing/suit/space/hardsuit/ert/paranormal/beserker",
  "/obj/item/nullrod/scythe/talking", "/obj/item/nullrod/armblade", "/obj/item/guardiancreator", "/obj/item/bedsheet/cult",
  "/obj/item/disk/design_disk/modkit_disc/resonator_blast", "/obj/item/disk/design_disk/modkit_disc/rapid_repeater",
  "/obj/item/disk/design_disk/modkit_disc/mob_and_turf_aoe", "/obj/item/disk/design_disk/modkit_disc/bounty", "/obj/item/borg/upgrade/modkit/lifesteal",
];
/** boss chests: one pick from their table */
const BOSS_LOOT: Record<string, string[]> = {
  "/obj/structure/closet/crate/necropolis/dragon": ["/obj/item/gun/magic/staff/spellblade", "/obj/item/lava_staff", "/obj/item/melee/ghost_sword", "/obj/item/dragons_blood"],
  "/obj/structure/closet/crate/necropolis/bubblegum": ["/obj/item/blood_contract", "/obj/item/clothing/suit/space/hardsuit/ert/paranormal/beserker"],
  "/obj/structure/closet/crate/necropolis/colossus": ["/obj/item/organ/vocal_cords/colossus"],
};

export class NecropolisChest extends Crate {
  override type = "/obj/structure/closet/crate/necropolis";
  override populateContents() {
    const boss = Object.entries(BOSS_LOOT).find(([p]) => this.isType(p))?.[1];
    const table = (boss ?? TENDRIL_LOOT).filter(typeExists);
    if (table.length) world.spawn(pick(table), this);
  }
}

/** Necropolis tendrils: keep spitting out monsters until someone kills them, then drop a chest */
export class Tendril extends Structure {
  override type = "/obj/structure/spawner/lavaland";
  spawned: Living[] = [];
  mobTypes(): string[] {
    const v = initial<unknown[]>(this.type, "mobTypes") ?? [];
    return v.map((x) => (x as { $type?: string })?.$type ?? String(x)).filter(typeExists);
  }
  override initialize() {
    super.initialize();
    SSnecropolis.tendrils.add(this);
  }
  spawnMob() {
    this.spawned = this.spawned.filter((m) => !m.destroyed && m.stat !== Stat.Dead);
    const max = Number(initial(this.type, "maxMobs") ?? 3);
    const types = this.mobTypes();
    if (this.spawned.length >= max || !types.length) return;
    const t = shuffle([...world.turfsInRange(this, 1)]).find((x) => !x.density && !x.contents.some((c) => c.density));
    if (!t) return;
    this.spawned.push(world.spawn<Living>(pick(types), t));
    this.visibleMessage(`<span class='danger'>A creature emerges from ${escapeHtml(this.name)}!</span>`);
  }
  override objDestruction(damageType: string) {
    const t = this.getTurf();
    if (t) {
      world.spawn("/obj/structure/closet/crate/necropolis/tendril", t);
      t.visibleMessage("<span class='boldannounce'>The tendril writhes in fury as the earth around it begins to crack and break apart!</span>");
      log(LogCategory.Game, `a necropolis tendril was destroyed at ${t.x},${t.y},${t.z}`);
    }
    super.objDestruction(damageType);
  }
}

class NecropolisSubsystem extends Subsystem {
  name = "Necropolis";
  override wait = 200; // 20 seconds
  tendrils = new Set<Tendril>();
  fire() {
    for (const t of this.tendrils) {
      if (t.destroyed) this.tendrils.delete(t);
      else t.spawnMob();
    }
  }
}
export const SSnecropolis = Master.add(new NecropolisSubsystem());

// Mobs drop their original loot list when they die (megafauna chests, goliath plates...)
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

/** Scatter tendrils and megafauna around lavaland, away from the mining base. The original cave gen did this */
export function populateLavaland() {
  const lvl = world.levelsWithTrait("mining")[0];
  if (!lvl) return;
  const floors = lvl.turfs.filter((t): t is Turf => !!t && !t.density && t.isType("/turf/open/floor/plating/asteroid") && !t.area.type.includes("mine/") && !t.contents.length);
  const farFrom = (t: Turf, others: Turf[], d: number) => others.every((o) => Math.abs(o.x - t.x) + Math.abs(o.y - t.y) > d);
  const placed: Turf[] = [];
  const place = (path: string, n: number) => {
    for (const t of shuffle(floors)) {
      if (n <= 0) break;
      if (!farFrom(t, placed, 25) || !typeExists(path)) continue;
      world.spawn(path, t);
      placed.push(t);
      n--;
    }
  };
  place("/obj/structure/spawner/lavaland", 3);
  place("/obj/structure/spawner/lavaland/goliath", 3);
  place("/obj/structure/spawner/lavaland/legion", 2);
  for (const boss of ["dragon", "bubblegum", "colossus", "hierophant", "blood_drunk_miner"]) place(`/mob/living/simple_animal/hostile/megafauna/${boss}`, 1);
  // The dwarfs' strange portal, where dead players migrate in as lava dwarfs (mining/dwarves.ts)
  place("/obj/machinery/migrant_spawner", 1);
  log(LogCategory.Game, `lavaland populated: ${placed.length} tendrils + megafauna`);
}

registerType("/obj/structure/closet/crate/necropolis", NecropolisChest);
registerType("/obj/structure/spawner/lavaland", Tendril);

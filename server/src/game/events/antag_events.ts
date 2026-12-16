// The antagonist events from modules/events: abductors, blob, lone operative (admin only), the fake nuclear
// explosion (badmin only), the departmental uprising (admin only, wizard event) and the portal storms. The ghost
// role events poll ghosts and drop the volunteers in.
import { globalProc } from "../../engine/datum";
import { stationName } from "../station_name";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Human, randomName } from "../mobs/human";
import { AntagDatum, AntagTeam, registerAntag } from "../antag/antag";
import { makeAbductorTeam } from "../antag/abductor";
import { blobEventSpawn } from "../antag/blob/index";
import { LoneOperative, OperativeRole } from "../antag/nukeops";
import { SpecialRole } from "../antag/roles";
import { landmarks, latejoinSpawnPoint } from "../jobs";
import { applyPrefsToHuman } from "../preferences";
import type { Player } from "../../net/player";
import { registerEvent } from "./events";
import { priorityAnnounce, messageAdmins } from "../announce";
import { playCinematic } from "../cinematic";
import { GhostRole, RoundEvent, SpawnStatus } from "./round_event";
import type { Turf } from "../../engine/turf";
import { log, LogCategory } from "../../log";
import { pick, pickNTake, rand } from "../util";
import { mindOf } from "../mind";

// ---- abductors ----
/** makeBody(): a new human at a latejoin spot with the ghost's own character, played by them */
function makeBodyFor(p: Player): Human | null {
  const T = latejoinSpawnPoint();
  if (!T) return null;
  const h = world.spawn<Human>("/mob/living/carbon/human", T);
  applyPrefsToHuman(h, p);
  p.setMob(h);
  return h;
}
/** /datum/round_event/ghost_role/abductor: two volunteers become a new team, while ships last */
class AbductorEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/abductor";
  override minimumRequired = 2;
  override roleName = "abductor team";
  protected override async spawnRole() {
    const candidates = await this.getCandidates(SpecialRole.Abductor, SpecialRole.Abductor);
    if (candidates.length < 2) return SpawnStatus.NotEnoughPlayers;
    const agent = makeBodyFor(pickNTake(candidates)!);
    const scientist = makeBodyFor(pickNTake(candidates)!);
    if (!agent || !scientist) return SpawnStatus.MapError;
    if (!makeAbductorTeam(agent, scientist)) return SpawnStatus.MapError;
    this.spawnedMobs.push(agent, scientist);
    return SpawnStatus.Successful;
  }
}
registerEvent({ id: "abductor", name: "Abductors", path: "/datum/round_event_control/abductor", fallbackWeight: 10, event: AbductorEvent });

// ---- blob ----
/** /datum/round_event/ghost_role/blob: announceWhen is -1, so it only announces when faked; the real blob's core makes its own announcement */
class BlobEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/blob";
  override roleName = "blob overmind";
  override announce() {
    priorityAnnounce(`Confirmed outbreak of level 5 biohazard aboard ${stationName()}. All personnel must contain the outbreak.`, "Biohazard Alert", "sound/ai/outbreak5");
  }
  protected override async spawnRole() {
    if (!landmarks("/obj/effect/landmark/blobstart").length) return SpawnStatus.MapError;
    const candidates = await this.getCandidates(SpecialRole.Blob, SpecialRole.Blob);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    const BC = blobEventSpawn(pick(candidates));
    if (!BC) return SpawnStatus.MapError;
    this.spawnedMobs.push(BC);
    return SpawnStatus.Successful;
  }
}
registerEvent({ id: "blob", name: "Blob", path: "/datum/round_event_control/blob", fallbackWeight: 10, event: BlobEvent });

// ---- lone operative ----
class OperativeEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/operative";
  override minimumRequired = 1;
  override roleName = "lone operative";
  protected override async spawnRole() {
    const candidates = await this.getCandidates(SpecialRole.Operative, SpecialRole.Operative);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    const selected = pickNTake(candidates)!;
    const spawnLocs = landmarks("/obj/effect/landmark/carpspawn").flatMap((L) => L.getTurf() ?? []);
    if (!spawnLocs.length) return SpawnStatus.MapError;
    // A body with fresh, random preferences
    const operative = world.spawn<Human>("/mob/living/carbon/human", pick(spawnLocs));
    operative.name = operative.realName = randomName(operative.gender ?? "male");
    selected.setMob(operative);
    const mind = mindOf(operative);
    mind.assignedRole = OperativeRole.Lone;
    mind.specialRole = OperativeRole.Lone;
    mind.active = true;
    mind.addAntagDatum(new LoneOperative());
    messageAdmins(`${selected.userkey} has been made into lone operative by an event.`);
    log(LogCategory.Game, `${selected.userkey} was spawned as a lone operative by an event.`);
    this.spawnedMobs.push(operative);
    return SpawnStatus.Successful;
  }
}
registerEvent({ id: "operative", name: "Lone Operative", path: "/datum/round_event_control/operative", fallbackWeight: 0, event: OperativeEvent });

// ---- the fake nuclear explosion ----
/** Oh no the station is gone! */
class FakeExplosion extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/fake_explosion";
  override start() {
    for (const p of world.players) if (p.mob && !p.inLobby) p.playSoundLocal({ file: "sound/machines/alarm", volume: 100 });
    globalProc.addTimer(() => void playCinematic("fake", "world"), 100);
  }
}
registerEvent({ id: "wiz_fake_explosion", name: "Fake Nuclear Explosion", path: "/datum/round_event_control/wizard/fake_explosion", fallbackWeight: 0, wizard: true, event: FakeExplosion });

// ---- departmental uprising ----
/** /datum/team/nation */
export class Nation extends AntagTeam {
  override type = "/datum/team/nation";
  override name = "Nation";
}
/** /datum/antagonist/separatist */
export class Separatist extends AntagDatum {
  override type = "/datum/antagonist/separatist";
  override name = "Separatists";
  override showNameInCheckAntagonists = true;
  nation: Nation | null = null;
  override createTeam(newTeam: AntagTeam | null) {
    if (newTeam instanceof Nation) this.nation = newTeam;
  }
  override getTeam() {
    return this.nation;
  }
  override greet() {
    this.body?.toChat(`<B>You are a separatist! ${e(this.nation?.name ?? "Nation")} forever! Protect the sovereignty of your newfound land with your comrades in arms!</B>`);
  }
}
const UPRISINGS: Record<string, { jobs: string[]; names: string[] }> = {
  // God help you
  grey: { jobs: ["Assistant"], names: ["Assa", "Mainte", "Tunnel", "Gris", "Grey", "Liath", "Grigio", "Ass", "Assi"] },
  white: { jobs: ["Chief Medical Officer", "Medical Doctor", "Chemist", "Geneticist", "Virologist"], names: ["Mede", "Healtha", "Recova", "Chemi", "Geneti", "Viro", "Psych"] },
  yellow: { jobs: ["Chief Engineer", "Station Engineer", "Atmospheric Technician"], names: ["Atomo", "Engino", "Power", "Teleco"] },
  purple: { jobs: ["Research Director", "Scientist", "Roboticist"], names: ["Sci", "Griffa", "Explosi", "Mecha", "Xeno"] },
  brown: { jobs: ["Quartermaster", "Cargo Technician", "Shaft Miner"], names: ["Cargo", "Guna", "Suppli", "Mule", "Crate", "Ore", "Mini", "Shaf"] },
  // The few, the proud, the technically aligned
  whatevercolorrepresentstheservicepeople: { jobs: ["Bartender", "Cook", "Botanist", "Clown", "Mime", "Janitor", "Chaplain"], names: ["Honka", "Boozo", "Fatu", "Danka", "Mimi", "Libra", "Jani", "Religi"] },
};
const NATION_SUFFIXES = ["stan", "topia", "land", "nia", "ca", "tova", "dor", "ador", "tia", "sia", "ano", "tica", "tide", "cis", "marea", "co", "taoide", "slavia", "stotzka"];
class DepRevolt extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/deprevolt";
  override start() {
    const tide = UPRISINGS[pick(Object.keys(UPRISINGS))];
    const nationName = pick(tide.names) + pick(NATION_SUFFIXES);
    const nation = new Nation();
    nation.name = nationName;
    const citizens: Human[] = [];
    for (const H of world.mobs) {
      if (!(H instanceof Human) || !H.mind) continue;
      const M = H.mind;
      if (!M.assignedRole || M.antagDatums.length || !tide.jobs.includes(M.assignedRole)) continue;
      citizens.push(H);
      M.addAntagDatum(new Separatist(), nation);
      log(LogCategory.Attack, `${H.userkey} was made into a separatist, long live ${nationName}!`);
    }
    if (citizens.length) messageAdmins(`The nation of ${nationName} has been formed. Affected jobs are ${tide.jobs.map((j) => `${j},`).join("")}`);
  }
}
registerEvent({ id: "wiz_deprevolt", name: "Departmental Uprising", path: "/datum/round_event_control/wizard/deprevolt", fallbackWeight: 0, wizard: true, event: DepRevolt });

// ---- portal storms ----
/** get_random_station_turf(): a random floor tile in a station area */
function randomStationTurf(): Turf | null {
  const lvl = world.level(world.stationZ);
  if (!lvl) return null;
  for (let i = 0; i < 200; i++) {
    const t = lvl.turfs[Math.floor(Math.random() * lvl.turfs.length)];
    if (t && !t.density && t.isType("/turf/open/floor") && t.area.requiresPower) return t;
  }
  return null;
}
class PortalStorm extends RoundEvent {
  static override readonly TYPE: string = "/datum/round_event/portal_storm";
  bossSpawn: (Turf | null)[] = [];
  /** Only configure this if you have hostiles */
  bossTypes: Record<string, number> = {};
  numberOfBosses = 0;
  nextBossSpawn = 0;
  hostilesSpawn: (Turf | null)[] = [];
  hostileTypes: Record<string, number> = {};
  numberOfHostiles = 0;
  override setup() {
    this.numberOfBosses = Object.values(this.bossTypes).reduce((a, b) => a + b, 0);
    this.numberOfHostiles = Object.values(this.hostileTypes).reduce((a, b) => a + b, 0);
    while (this.numberOfBosses > this.bossSpawn.length) this.bossSpawn.push(randomStationTurf());
    while (this.numberOfHostiles > this.hostilesSpawn.length) this.hostilesSpawn.push(randomStationTurf());
    this.nextBossSpawn = this.startWhen + Math.ceil((2 * this.numberOfHostiles) / this.numberOfBosses);
  }
  override announce() {
    for (const p of world.players) if (p.mob && !p.inLobby) p.playSoundLocal({ file: "sound/magic/lightning_chargeup", volume: 100 });
    globalProc.addTimer(() => {
      priorityAnnounce(`Massive bluespace anomaly detected en route to ${stationName()}. Brace for impact.`, "", "sound/ai/attention");
      globalProc.addTimer(() => {
        for (const p of world.players) if (p.mob && !p.inLobby) p.playSoundLocal({ file: "sound/magic/lightningbolt", volume: 100 });
      }, 20);
    }, 80);
  }
  override tick() {
    this.spawnEffects(randomStationTurf());
    if (this.spawnHostile()) {
      const type = this.takeType(this.hostileTypes);
      this.spawnMob(type, this.hostilesSpawn);
    }
    if (this.spawnBoss()) {
      const type = this.takeType(this.bossTypes);
      this.spawnMob(type, this.bossSpawn);
    }
    this.timeToEnd();
  }
  /** One of a type, dropping it from the table once there are none left */
  private takeType(table: Record<string, number>): string | null {
    const types = Object.keys(table);
    if (!types.length) return null;
    const type = pick(types);
    table[type]--;
    if (!table[type]) delete table[type];
    return type;
  }
  private spawnMob(type: string | null, spawnList: (Turf | null)[]) {
    if (!type) return;
    const T = pickNTake(spawnList);
    if (!T) return;
    world.spawn(type, T);
    this.spawnEffects(T);
  }
  /** A green energy ball flickers over the spot, with a crack of lightning */
  private spawnEffects(T: Turf | null) {
    if (!T) {
      log(LogCategory.Game, "Portal Storm failed to spawn effect due to an invalid location.");
      return;
    }
    world.fx({ kind: "flick", icon: "icons/obj/tesla_engine/energy_ball", state: "energy_ball_fast", x: T.x, y: T.y, duration: 1500, color: "#00FF00" } as never, T);
    T.playSound("sound/magic/lightningbolt.ogg", rand(80, 100), true);
  }
  private spawnHostile() {
    if (!Object.keys(this.hostileTypes).length) return false;
    return this.activeFor % 2 === 0;
  }
  private spawnBoss() {
    if (!Object.keys(this.bossTypes).length) return false;
    if (this.activeFor !== this.nextBossSpawn) return false;
    this.nextBossSpawn += Math.ceil(this.numberOfHostiles / this.numberOfBosses);
    return true;
  }
  private timeToEnd() {
    if (!Object.keys(this.hostileTypes).length && !Object.keys(this.bossTypes).length) this.endWhen = this.activeFor;
    if (!this.numberOfHostiles && this.numberOfBosses) this.endWhen = this.activeFor;
  }
}
class PortalStormSyndicate extends PortalStorm {
  static override readonly TYPE = "/datum/round_event/portal_storm/syndicate_shocktroop";
  override bossTypes = { "/mob/living/simple_animal/hostile/syndicate/melee/space/stormtrooper": 2 };
  override hostileTypes = { "/mob/living/simple_animal/hostile/syndicate/melee/space": 8, "/mob/living/simple_animal/hostile/syndicate/ranged/space": 2 };
}
class PortalStormNarsie extends PortalStorm {
  static override readonly TYPE = "/datum/round_event/portal_storm/portal_storm_narsie";
  override bossTypes = { "/mob/living/simple_animal/hostile/construct/builder": 6 };
  override hostileTypes = { "/mob/living/simple_animal/hostile/construct/armored/hostile": 8, "/mob/living/simple_animal/hostile/construct/wraith/hostile": 6 };
}
registerEvent({ id: "portal_storm_syndicate", name: "Portal Storm: Syndicate Shocktroops", path: "/datum/round_event_control/portal_storm_syndicate", fallbackWeight: 2, event: PortalStormSyndicate });
registerEvent({ id: "portal_storm_narsie", name: "Portal Storm: Constructs", path: "/datum/round_event_control/portal_storm_narsie", fallbackWeight: 0, event: PortalStormNarsie });
registerAntag(Separatist);

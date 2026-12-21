// Mob spawners. Ported from modules/awaymissions/corpse.dm and game/objects/structures/ghost_role_spawners.dm:
// corpses placed by mappers come into being dead (in their outfit, with their damage), and ghost role spawners
// (ash walker eggs, golem shells, hermits, the free golem ship, lifebringers...) wait for a ghost to click them
// and become that person, with the role's flavour text
import { Effect } from "./effects/effects";
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";
import { registerType } from "../engine/registry";
import { resolvedVars, typeExists } from "../engine/typetree";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Observer } from "./mobs/observer";
import { equipOutfit, jobList } from "./jobs";
import type { Atom } from "../engine/atom";
import type { Item } from "../engine/item";
import { randomHairStyle, randomFacialHairStyle, randomSkinTone } from "./mobs/appearance_data";
import { SSticker } from "./ticker";
import { CustomAntag } from "./antag/antag";
import { GenericObjective } from "./antag/objective";
import { forceContractDisease, makeDisease } from "./disease/disease";
import { mindOf } from "./mind";
import { pick } from "./util";
import { log, LogCategory } from "../log";
import { registerUI } from "./ui";

const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

// Anything can ask for a species change by event (lichdom, golem shells...)
world.events.on("setSpecies", (m: Mob, id: string) => {
  if (m instanceof Human) m.setSpecies(id);
});

/** mob_spawn/human's own slots: -1 keeps the outfit's, a type replaces it, and null leaves the slot empty */
const OUTFIT_SLOTS = ["uniform", "rHand", "lHand", "suit", "shoes", "gloves", "ears", "glasses", "mask", "head", "belt", "rPocket", "lPocket", "back", "id", "neck", "backpackContents", "suitStore"];

/** Anything a ghost can click to become something: mob spawners, swarmer shells, construct chassis */
export type GhostSpawner = Atom & { flavourText?: string };
/** GLOB.mob_spawners: the ghost role spawners waiting for someone, by name (the Spawners Menu) */
const SPAWNERS = new Map<string, Set<GhostSpawner>>();
/** LAZYADD(GLOB.mob_spawners[name], src) */
export function registerSpawner(a: GhostSpawner) {
  let set = SPAWNERS.get(a.name);
  if (!set) SPAWNERS.set(a.name, (set = new Set()));
  set.add(a);
}
export function unregisterSpawner(a: GhostSpawner) {
  for (const [name, set] of SPAWNERS) {
    if (!set.delete(a)) continue;
    if (!set.size) SPAWNERS.delete(name);
  }
}
export function mobSpawners(): Map<string, GhostSpawner[]> {
  const out = new Map<string, GhostSpawner[]>();
  for (const [name, set] of SPAWNERS) {
    const live = [...set].filter((s) => !s.destroyed && s.loc);
    if (live.length) out.set(name, live);
  }
  return out;
}

export class MobSpawn extends Effect {
  override type = "/obj/effect/mob_spawn";
  override anchored = true;
  mobType: unknown = null;
  mobName = "";
  mobGender: unknown = null;
  death = true;
  roundstart = true;
  instant = false;
  flavourText = "The mapper forgot to set this!";
  faction: unknown = null;
  permanent = false;
  random = false;
  uses = 1;
  bruteDamage = 0;
  oxyDamage = 0;
  burnDamage = 0;
  /** disease: one they start with */
  disease: unknown = null;
  mobColor: string | null = null;
  assignedrole: string | null = null;
  showFlavour = true;
  ghostUsable = true;
  /** banType: the role ban that keeps you out */
  banType = "lavaland";
  /** objectives: given as a custom antagonist's objectives (hotel staff and the like) */
  objectives: unknown = null;
  // mob_spawn/human
  disablePda = true;
  disableSensors = true;
  idJob: string | null = null;
  idAccess: string | null = null;
  idAccessList: unknown = null;
  hairStyle: string | null = null;
  facialHairStyle: string | null = null;
  skinTone: string | null = null;
  /** outfit: the outfit it's dressed in, its path */
  outfit: unknown = null;
  /** Changes made to this spawner's outfit instance (a zombie's, without its hand items) */
  outfitVars: Record<string, unknown> | null = null;
  mobSpecies: unknown = null;
  created = false;
  /** Not in the original: the off-station role group the ghost role budget keeps or clears (overmap/spawner_budget.ts) */
  budgetGroup: string | null = null;
  override initialize() {
    super.initialize();
    // Spawned mid-round (a legion dying, a crate opened): corpses appear right away
    if (this.instant || (this.roundstart && SSticker.phase === "playing")) this.addTimer(() => this.create(null), 1);
    else if (this.ghostUsable && !this.roundstart) registerSpawner(this);
  }
  override destroy() {
    unregisterSpawner(this);
    // Sleepers and pods leave their empty shell behind
    const leaves = this.leaves();
    const t = this.getTurf();
    if (leaves && t && typeExists(leaves) && !world.loading) world.spawn(leaves, t).dir = this.dir;
    super.destroy();
  }
  /** What's left when the spawner is used up (an empty sleeper) */
  leaves(): string | null {
    return null;
  }
  /** special(): what a particular role does to its new body, after the player is in it */
  special(_m: Living, _player: import("../net/player").Player | null) {}
  /** Map-loaded spawners: roundstart ones (corpses) fire straight away */
  lateInitialize() {
    if (this.roundstart && !this.created) this.create(null);
  }
  override attackGhost(user: Mob) {
    if (SSticker.phase !== "playing" || !this.loc || !this.ghostUsable || this.roundstart) return false;
    if (!this.uses) return user.toChat("<span class='warning'>This spawner is out of charges!</span>"), true;
    const player = [...world.players].find((p) => p.mob === user);
    if (!player) return false;
    if (player.isRoleBanned(this.banType)) return user.toChat("<span class='warning'>You are jobanned!</span>"), true;
    if (!this.allowSpawn(user)) return true;
    // alert("Become [mob_name]? (Warning, You can no longer be cloned!)"). Not in the original: a spawner with no
    // mob_name (most of them) asks by its own name, not "Become ?"
    player.openWindow({ id: `alert:mobspawn${this.id}`, kind: "alert", title: "", width: 380, height: 160, data: { message: `Become ${this.becomeName()}? (Warning, You can no longer be cloned!)`, buttons: ["Yes", "No"], ui: "mobspawn", action: "become", arg: "answer", extra: { spawner: this.id } } });
    return true;
  }
  /** Who a ghost is asked to become: mob_name, else the spawner's own name (a role, as "Syndicate Comms Agent"),
   *  else for a plain sleeper the kind of mob it makes ("a cow") */
  becomeName(): string {
    if (this.mobName) return this.mobName;
    const article = (n: string) => (/^[A-Z]/.test(n) ? n : `${/^[aeiou]/i.test(n) ? "an" : "a"} ${n}`);
    if (this.name && !/^(sleeper|unknown)$/i.test(this.name)) return article(this.name);
    const path = this.mobPath();
    const mobName = path && typeExists(path) ? String(resolvedVars(path).name ?? "") : "";
    return mobName ? article(mobName) : article(this.name || "someone");
  }
  /** allow_spawn(): override this to add spawn limits to a ghost role */
  protected allowSpawn(_user: Mob): boolean {
    return true;
  }
  /** The ghost said yes */
  becomeBy(player: import("../net/player").Player) {
    if (this.destroyed || !this.loc || !this.uses || !(player.mob instanceof Observer)) return;
    log(LogCategory.Game, `${player.userkey} became ${this.mobName || this.name}`);
    this.create(player);
  }
  mobPath() {
    return pathOf(this.mobType) ?? (this.isType("/obj/effect/mob_spawn/human") ? "/mob/living/carbon/human" : null);
  }
  create(player: import("../net/player").Player | null) {
    const path = this.mobPath();
    const t = this.getTurf();
    if (!path || !t || !typeExists(path)) return;
    this.created = true;
    const m = world.spawn<Living>(path, t);
    if (!this.random) {
      m.realName = this.mobName || m.name;
      if (this.mobName) m.name = this.mobName;
      const g = pathOf(this.mobGender) ?? (this.mobGender as { $raw?: string } | null)?.$raw;
      if ("gender" in m) m.gender = g ? g.toLowerCase() : pick(["male", "female"]);
    }
    const f = this.faction;
    if (f) m.faction = Array.isArray(f) ? f.map(String) : [String(f)];
    const disease = pathOf(this.disease);
    if (disease) forceContractDisease(m, makeDisease(disease));
    // Kills the new mob
    if (this.death) m.death(true);
    m.adjustOxyLoss(this.oxyDamage);
    m.adjustBruteLoss(this.bruteDamage);
    m.adjustFireLoss(this.burnDamage);
    m.color = this.mobColor;
    this.equip(m);
    if (player) {
      player.setMob(m);
      if (this.showFlavour) m.toChat(this.flavourText);
      const mind = mindOf(m);
      const objectives = Array.isArray(this.objectives) ? this.objectives.map(String) : this.objectives ? [String(this.objectives)] : [];
      if (objectives.length) {
        const A = mind.addAntagDatum(new CustomAntag());
        for (const text of objectives) {
          const O = new GenericObjective(mind);
          O.explanationText = text;
          A?.objectives.push(O);
        }
      }
      if (this.assignedrole) mind.assignedRole = this.assignedrole;
      this.special(m, player);
      mind.name = m.realName;
    }
    if (this.uses > 0) this.uses--;
    if (!this.permanent && !this.uses) this.qdel();
  }
  equip(m: Living) {
    if (!(m instanceof Human)) return;
    const v = resolvedVars(this.type) as Record<string, unknown>;
    const species = pathOf(this.mobSpecies);
    if (species) m.setSpecies(species);
    // Someone random goes by a name of their own kind's
    if (this.random) m.name = m.realName = m.species.randomName(m.gender, true);
    m.underwear = m.undershirt = m.socks = "Nude";
    // Hair and skin: the mapper's, or random
    m.hairStyle = this.hairStyle ?? randomHairStyle(m.gender);
    m.facialHairStyle = this.facialHairStyle ?? randomFacialHairStyle(m.gender);
    m.skinTone = this.skinTone ?? randomSkinTone();
    const outfitVars: Record<string, unknown> = { ...this.outfitVars };
    const own = this as unknown as Record<string, unknown>;
    for (const slot of OUTFIT_SLOTS) {
      const T = slot in own ? own[slot] : v[slot];
      if (T !== undefined && typeof T !== "number") outfitVars[slot] = T;
    }
    const outfit = pathOf(this.outfit);
    equipOutfit(m, outfit && typeExists(outfit) ? outfit : "/datum/outfit", { outfitVars });
    if (v.husk) m.drain();
    else m.cureHusk();
    // Corpse PDAs stay out of the messenger list, and suit sensors off so the crew monitor doesn't find ruins
    if (this.disablePda) for (const pda of m.allItems().filter((i) => i.isType("/obj/item/pda"))) (pda as Item & { hidden?: boolean }).hidden = true;
    if (this.disableSensors && m.slots.w_uniform) (m.slots.w_uniform as Item & { sensorMode?: number }).sensorMode = 0;
    const id = m.slots.wear_id as (Item & { access?: number[]; assignment?: string; registeredName?: string; updateLabel?(): void }) | null;
    if (id?.isType("/obj/item/card/id")) {
      if (this.idAccess) {
        const job = jobList().find((j) => j.title === this.idAccess);
        if (job) id.access = [...job.access];
      }
      if (Array.isArray(this.idAccessList)) id.access = [...new Set([...(id.access ?? []), ...this.idAccessList.map(Number)])];
      if (this.idJob) id.assignment = this.idJob;
      id.registeredName = m.realName;
      id.updateLabel?.();
    }
    m.updateIcon();
  }
}

registerType("/obj/effect/mob_spawn", MobSpawn);

registerUI("mobspawn", (p, action, params) => {
  const s = world.get(Number(params.spawner));
  if (action === "become" && params.answer === "Yes" && s instanceof MobSpawn) s.becomeBy(p);
});

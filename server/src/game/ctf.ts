// Capture the flag, from modules/awaymissions/capture_the_flag.dm. The arena on the CentCom level has a red and a
// blue controller; ghosts click one to join that team and spawn as a synth in shielded gear with guns that only
// hurt other players. Carry the enemy's flag to your own controller three times to win. Admins toggle it from the
// Secrets panel, or four ghosts can vote to start a game. Control points work like king of the hill.
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import type { Atom } from "../engine/atom";
import { Item } from "../engine/item";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import type { Movable } from "../engine/movable";
import { registerType } from "../engine/registry";
import { Trait } from "../engine/traits";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Machinery } from "./machinery/machinery";
import { Projectile } from "./combat/weapons";
import { Trap } from "./objects/traps";
import { SecurityBarricade } from "./objects/barricades";
import { equipOutfit } from "./jobs";
import { applyPrefsToHuman } from "./preferences";
import { notifyGhosts } from "./mobs/observer";
import { messageAdmins } from "./announce";
import { SSticker } from "./ticker";
import { secretsHooks } from "../admin/secrets";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";

const WHITE_TEAM = "White";
const RED_TEAM = "Red";
const BLUE_TEAM = "Blue";
const FLAG_RETURN_TIME = 200;
const INSTAGIB_RESPAWN = 50;
const DEFAULT_RESPAWN = 150;
const AMMO_DROP_LIFETIME = 300;
const CTF_REQUIRED_PLAYERS = 4;
const NODROP = 2;
const FREQ_CTF_RED = 1215;
const FREQ_CTF_BLUE = 1217;

const inCtfArea = (m: Atom) => !!m.getTurf()?.area?.isType("/area/ctf");
function tellArena(html: string) {
  for (const p of world.players) if (p.mob && inCtfArea(p.mob)) p.toChat(html);
}
const controllers = () => [...world.atoms.values()].filter((a): a is CtfController => a instanceof CtfController && !a.destroyed);

/** is_ctf_target(): barriers and players in the CTF hardsuit */
export function isCtfTarget(t: Atom | null): boolean {
  if (!t) return false;
  if (t.isType("/obj/structure/barricade/security/ctf")) return true;
  return t instanceof Human && !!t.slots.wear_suit?.isType("/obj/item/clothing/suit/space/hardsuit/shielded/ctf");
}

// ---- the flags ----
export class CtfFlag extends Item {
  override type = "/obj/item/twohanded/ctf";
  team = WHITE_TEAM;
  resetCooldown = 0;
  anyoneCanPickup = true;
  reset: Atom | null = null;
  resetPath = "/obj/effect/ctf/flag_reset";
  returning = false;
  override initialize() {
    super.initialize();
    this.anchored = true;
    if (this.isType("/obj/item/twohanded/ctf/red")) {
      this.team = RED_TEAM;
      this.resetPath = "/obj/effect/ctf/flag_reset/red";
    } else if (this.isType("/obj/item/twohanded/ctf/blue")) {
      this.team = BLUE_TEAM;
      this.resetPath = "/obj/effect/ctf/flag_reset/blue";
    }
    if (!this.reset) this.reset = world.spawn(this.resetPath, this.getTurf());
  }
  override destroy() {
    this.reset?.qdel();
    this.reset = null;
    super.destroy();
  }
  /** process(): back to base if nobody picks it up in time */
  tick() {
    if (this.destroyed || !this.returning) return;
    if (isCtfTarget(this.loc)) {
      this.returning = false;
      return;
    }
    if (world.time > this.resetCooldown) {
      this.returning = false;
      if (this.reset) this.forceMove(this.reset.getTurf());
      tellArena(`<span class='userdanger'>The ${e(this.name)} has been returned to base!</span>`);
      return;
    }
    this.addTimer(() => this.tick(), 10);
  }
  override attackHand(user: Mob) {
    if (!(user instanceof Living)) return true;
    if (!isCtfTarget(user) && !this.anyoneCanPickup) {
      user.toChat("<span class='warning'>Non-players shouldn't be moving the flag!</span>");
      return true;
    }
    if (user instanceof Human && user.faction.includes(this.team)) {
      user.toChat("<span class='warning'>You can't move your own flag!</span>");
      return true;
    }
    if (this.loc === user && !user.dropItem(this)) return true;
    this.anchored = false;
    if (!user.putInActiveHand(this)) {
      this.dropped(user);
      return true;
    }
    user.anchored = true;
    this.returning = false;
    tellArena(`<span class='userdanger'>The ${e(this.name)} has been taken!</span>`);
    return true;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.anchored = false;
    this.resetCooldown = world.time + FLAG_RETURN_TIME;
    this.returning = true;
    this.addTimer(() => this.tick(), 10);
    tellArena(`<span class='userdanger'>The ${e(this.name)} has been dropped!</span>`);
    this.anchored = true;
  }
}
registerType("/obj/item/twohanded/ctf", CtfFlag);

// ---- the controllers ----
const peopleWhoWantToPlay = new Set<string>();
let arenaReset = false;

export class CtfController extends Machinery {
  override type = "/obj/machinery/capture_the_flag";
  team = WHITE_TEAM;
  teamSpan = "";
  points = 0;
  pointsToWin = 3;
  respawnCooldown = DEFAULT_RESPAWN;
  controlPoints = 0;
  controlPointsToWin = 180;
  teamMembers = new Set<string>();
  spawnedMobs = new Set<Human>();
  recentlyDead = new Set<string>();
  ctfEnabled = false;
  ctfGear = "/datum/outfit/ctf";
  instagibGear = "/datum/outfit/ctf/instagib";
  deadBarricades = new Set<Atom>();
  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/capture_the_flag/red")) {
      this.team = RED_TEAM;
      this.teamSpan = "redteamradio";
      this.ctfGear = "/datum/outfit/ctf/red";
      this.instagibGear = "/datum/outfit/ctf/red/instagib";
    } else if (this.isType("/obj/machinery/capture_the_flag/blue")) {
      this.team = BLUE_TEAM;
      this.teamSpan = "blueteamradio";
      this.ctfGear = "/datum/outfit/ctf/blue";
      this.instagibGear = "/datum/outfit/ctf/blue/instagib";
    }
    this.teamMembers = new Set();
    this.spawnedMobs = new Set();
    this.recentlyDead = new Set();
    this.deadBarricades = new Set();
  }
  /** process(): anyone in crit is reaped, everyone else heals a little */
  override process() {
    const area = this.getTurf()?.area;
    if (this.ctfEnabled && area) sweepDroppedGear(area);
    for (const m of [...this.spawnedMobs]) {
      if (m.destroyed) {
        this.spawnedMobs.delete(m);
        continue;
      }
      if (m.stat !== Stat.Conscious || m.health <= 0) this.dustOld(m);
      else {
        m.adjustBruteLoss(-5);
        m.adjustFireLoss(-5);
      }
    }
    return undefined;
  }
  /** attack_ghost(): join this team, or vote to start a game */
  override attackGhost(user: Mob) {
    const p = [...world.players].find((pl) => pl.mob === user);
    if (!p) return true;
    if (!this.ctfEnabled) {
      if (p.isAdmin()) {
        toggleAllCtf(p);
        return true;
      }
      peopleWhoWantToPlay.add(p.ckey);
      const remaining = CTF_REQUIRED_PLAYERS - peopleWhoWantToPlay.size;
      if (remaining <= 0) {
        peopleWhoWantToPlay.clear();
        toggleAllCtf(null);
      } else user.toChat(`<span class='notice'>CTF has been requested. ${peopleWhoWantToPlay.size}/${CTF_REQUIRED_PLAYERS} have readied up.</span>`);
      return true;
    }
    if (SSticker.phase !== "playing") return true;
    if (this.teamMembers.has(p.ckey)) {
      if (this.recentlyDead.has(p.ckey)) {
        user.toChat(`<span class='warning'>It must be more than ${this.respawnCooldown / 10} seconds from your last death to respawn!</span>`);
        return true;
      }
      this.spawnTeamMember(p);
      return true;
    }
    for (const c of controllers()) {
      if (c === this || !c.ctfEnabled) continue;
      if (c.teamMembers.has(p.ckey)) {
        user.toChat("<span class='warning'>No switching teams while the round is going!</span>");
        return true;
      }
      if (c.teamMembers.size < this.teamMembers.size) {
        user.toChat(`<span class='warning'>${this.team} has more team members than ${c.team}! Try joining ${c.team} team to even things up.</span>`);
        return true;
      }
    }
    this.teamMembers.add(p.ckey);
    this.spawnTeamMember(p);
    return true;
  }
  /** ctf_dust_old(): a dead player leaves an ammo pickup and has to wait to respawn */
  dustOld(body: Living) {
    if (!(body instanceof Human) || !body.faction.includes(this.team)) return;
    world.spawn("/obj/effect/ctf/ammo", body.getTurf());
    const ckey = body.ckey;
    if (ckey) {
      this.recentlyDead.add(ckey);
      this.addTimer(() => this.recentlyDead.delete(ckey), this.respawnCooldown);
    }
    this.spawnedMobs.delete(body as Human);
    body.dust();
  }
  /** spawn_team_member(): a synth in the team's gear */
  spawnTeamMember(p: Player) {
    const old = p.mob;
    if (old instanceof Human && this.spawnedMobs.has(old)) this.dustOld(old);
    const m = world.spawn<Human>("/mob/living/carbon/human", this.getTurf());
    applyPrefsToHuman(m, p);
    m.setSpecies("synth");
    p.setMob(m);
    m.faction.push(this.team);
    equipCtf(m, this.ctfGear);
    this.spawnedMobs.add(m);
    log(LogCategory.Game, `${p.ckey} joined CTF team ${this.team}`);
  }
  /** Capturing: bring the enemy flag here */
  override attackBy(item: Item, user: Mob) {
    if (item instanceof CtfFlag) {
      if (item.team !== this.team) {
        user.unequip(item, true);
        item.forceMove(item.reset?.getTurf() ?? null);
        item.anchored = true;
        user.anchored = false;
        this.points++;
        tellArena(`<span class='userdanger ${this.teamSpan}'>${e((user as Human).realName ?? user.name)} has captured the ${e(item.name)}, scoring a point for ${this.team} team! They now have ${this.points}/${this.pointsToWin} points!</span>`);
      }
      if (this.points >= this.pointsToWin) this.victory();
      return true;
    }
    return super.attackBy(item, user);
  }
  victory() {
    for (const m of [...world.mobs]) {
      if (!inCtfArea(m)) continue;
      m.toChat(`<span class='narsie ${this.teamSpan}'>${this.team} team wins!</span>`);
      m.toChat("<span class='userdanger'>Teams have been cleared. Click on the machines to vote to begin another round.</span>");
      for (const i of [...m.held]) if (i instanceof CtfFlag) m.dropItem(i);
      if (m instanceof Living) m.dust();
    }
    for (const cp of [...world.atoms.values()]) if (cp instanceof ControlPoint) {
      cp.iconState = "dominator";
      cp.controlling = null;
      cp.updateIcon();
    }
    for (const c of controllers()) if (c.ctfEnabled) {
      c.points = 0;
      c.controlPoints = 0;
      c.ctfEnabled = false;
      c.teamMembers.clear();
    }
    arenaReset = false;
  }
  toggleCtf() {
    if (!this.ctfEnabled) {
      this.startCtf();
      return true;
    }
    this.stopCtf();
    return false;
  }
  startCtf() {
    this.ctfEnabled = true;
    for (const d of [...this.deadBarricades]) {
      if (!d.destroyed) {
        world.spawn("/obj/structure/barricade/security/ctf", d.getTurf());
        d.qdel();
      }
    }
    this.deadBarricades.clear();
    notifyGhosts(`${this.name} has been activated!`, { source: this, action: "attack", header: "CTF" });
    if (!arenaReset) {
      this.resetArena();
      arenaReset = true;
    }
  }
  /** reset_the_arena(): structures repaired, litter cleared */
  resetArena() {
    const area = this.getTurf()?.area;
    if (!area) return;
    for (const t of area.turfs) for (const a of [...t.contents]) {
      if (a instanceof Living || a.isType("/mob")) continue;
      if (a.isType("/obj/structure")) {
        const s = a as Atom & { objIntegrity?: number; maxIntegrity?: number };
        if (s.maxIntegrity) s.objIntegrity = s.maxIntegrity;
      } else if (!a.isType("/obj/machinery") && !a.isType("/obj/effect/ctf") && !a.isType("/obj/item/twohanded/ctf")) a.qdel();
    }
  }
  stopCtf() {
    this.ctfEnabled = false;
    arenaReset = false;
    const area = this.getTurf()?.area;
    for (const m of [...world.mobs]) if (m.getTurf()?.area === area && m.ckey && this.teamMembers.has(m.ckey) && m instanceof Living) m.dust();
    this.teamMembers.clear();
    this.spawnedMobs.clear();
    this.recentlyDead.clear();
  }
}
registerType("/obj/machinery/capture_the_flag", CtfController);

/** instagib_mode() / normal_mode(): one-shot lasers and faster respawns, or back again */
export function instagibMode(on: boolean) {
  for (const c of controllers()) if (c.ctfEnabled) {
    c.ctfGear = on ? c.instagibGear : c.instagibGear.replace("/instagib", "");
    c.respawnCooldown = on ? INSTAGIB_RESPAWN : DEFAULT_RESPAWN;
  }
}

/** The outfit, then post_equip(): the clothes can't come off, the ID gets your name, the team radio channel */
function equipCtf(h: Human, outfit: string) {
  equipOutfit(h, outfit);
  const id = h.slots.wear_id as (Item & { registeredName?: string | null; updateLabel?(): void }) | null;
  if (id) {
    id.registeredName = h.realName;
    id.updateLabel?.();
  }
  for (const slot of ["wear_id", "wear_suit", "gloves", "shoes", "w_uniform", "ears"] as const) {
    const i = h.slots[slot];
    if (i) i.itemFlags |= NODROP;
  }
  const radio = h.slots.ears as (Item & { frequency?: number; freqlock?: boolean; independent?: boolean }) | null;
  if (radio && (outfit.includes("/red") || outfit.includes("/blue"))) {
    radio.frequency = outfit.includes("/red") ? FREQ_CTF_RED : FREQ_CTF_BLUE;
    radio.freqlock = true;
    radio.independent = true;
  }
  // stunmod 0
  if (outfit.includes("/red") || outfit.includes("/blue")) h.traits.add(Trait.StunImmune);
}

/** toggle_all_ctf() */
export function toggleAllCtf(p: Player | null) {
  let enabled = false;
  let area: { turfs: Iterable<{ contents: Atom[] }> } | null = null;
  for (const c of controllers()) {
    enabled = c.toggleCtf();
    area = c.getTurf()?.area ?? area;
  }
  if (area) for (const t of area.turfs) for (const a of t.contents) if (a.isType("/obj/machinery/power/emitter")) (a as Atom & { active: boolean }).active = enabled;
  messageAdmins(`${p?.ckey ?? "The ghosts"} has ${enabled ? "enabled" : "disabled"} CTF!`);
  notifyGhosts(`CTF has been ${enabled ? "enabled" : "disabled"}!`, { sound: "sound/effects/ghost2.ogg" });
  return enabled;
}
secretsHooks.toggleCtf = (p) => void toggleAllCtf(p);

// ---- the guns: they only hurt CTF targets, and vanish when dropped ----
export class CtfProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/ctf";
  override prehit(target: Atom) {
    super.prehit(target);
    this.damage = isCtfTarget(target) ? (this.isType("/obj/item/projectile/beam/ctf") ? 150 : 60) : 0;
  }
}
registerType("/obj/item/projectile/bullet/ctf", CtfProjectile);
registerType("/obj/item/projectile/beam/ctf", CtfProjectile);
/** floor_vanish(): CTF guns and magazines don't stay on the floor */
const VANISHING = ["/obj/item/gun/ballistic/automatic/pistol/deagle/ctf", "/obj/item/gun/ballistic/automatic/laser/ctf", "/obj/item/ammo_box/magazine/recharge/ctf"];
export function sweepDroppedGear(area: { turfs: Iterable<{ contents: Atom[] }> }) {
  for (const t of area.turfs) for (const a of [...t.contents]) if (VANISHING.some((v) => a.isType(v))) a.qdel();
}

// ---- spawn protection ----
export class CtfTrap extends Trap {
  override type = "/obj/structure/trap/ctf";
  team = WHITE_TEAM;
  override initialize() {
    super.initialize();
    this.timeBetweenTriggers = 1;
    this.team = this.isType("/obj/structure/trap/ctf/red") ? RED_TEAM : this.isType("/obj/structure/trap/ctf/blue") ? BLUE_TEAM : WHITE_TEAM;
  }
  override examine() {
    return [];
  }
  override crossed(thing: Movable) {
    if (!(thing instanceof Living) || !isCtfTarget(thing)) return;
    if (!(thing instanceof Human) || !thing.faction.includes(this.team)) {
      thing.toChat("<span class='danger'><B>Stay out of the enemy spawn!</B></span>");
      thing.death();
    }
  }
}
registerType("/obj/structure/trap/ctf", CtfTrap);

// ---- barriers ----
export class CtfBarricade extends SecurityBarricade {
  override type = "/obj/structure/barricade/security/ctf";
  override deployTime = 0;
  override deployMessage = false;
  override makeDebris() {
    world.spawn("/obj/effect/ctf/dead_barricade", this.getTurf());
  }
}
registerType("/obj/structure/barricade/security/ctf", CtfBarricade);
world.events.on("atomSpawned", (a: Atom) => {
  if (!a.isType("/obj/effect/ctf/dead_barricade")) return;
  for (const c of controllers()) c.deadBarricades.add(a);
});

// ---- ammo pickups: walk over one to get your gear back ----
world.events.on("atomSpawned", (a: Atom) => {
  if (!a.isType("/obj/effect/ctf/ammo")) return;
  a.addTimer(() => a.destroyed || a.qdel(), AMMO_DROP_LIFETIME);
});
world.events.on("mobMoved", (m: Mob) => {
  if (!(m instanceof Human)) return;
  const pickup = m.getTurf()?.contents.find((c) => c.isType("/obj/effect/ctf/ammo"));
  if (!pickup) return;
  for (const c of controllers()) {
    if (!c.spawnedMobs.has(m)) continue;
    for (const g of [...m.allItems(), ...m.held]) if (g && g.isType("/obj/item/gun")) g.qdel();
    equipCtf(m, c.ctfGear);
    m.toChat("<span class='notice'>Ammunition reloaded!</span>");
    m.playSound("sound/weapons/shotgunpump.ogg", 50, true, -1);
    pickup.qdel();
    break;
  }
});

// ---- control points ----
export class ControlPoint extends Machinery {
  override type = "/obj/machinery/control_point";
  controlling: CtfController | null = null;
  pointRate = 1;
  override process() {
    const c = this.controlling;
    if (c) {
      c.controlPoints += this.pointRate;
      if (c.controlPoints >= c.controlPointsToWin) c.victory();
    }
    return undefined;
  }
  override attackBy(_item: Item, user: Mob) {
    void this.capture(user);
    return true;
  }
  override attackHand(user: Mob) {
    void this.capture(user);
    return true;
  }
  async capture(user: Mob) {
    if (!(await user.doAfter(30, this))) return;
    for (const c of controllers()) {
      if (!c.ctfEnabled || !user.ckey || !c.teamMembers.has(user.ckey)) continue;
      this.controlling = c;
      this.iconState = `dominator-${c.team}`;
      this.updateIcon();
      tellArena(`<span class='userdanger'>${e((user as Human).realName ?? user.name)} has captured the ${e(this.name)}, claiming it for ${c.team}! Go take it back!</span>`);
      break;
    }
  }
}
registerType("/obj/machinery/control_point", ControlPoint);

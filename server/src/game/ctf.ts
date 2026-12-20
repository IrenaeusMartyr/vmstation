// Capture the flag, against modules/awaymissions/capture_the_flag.dm. The arena on the CentCom level has a red and a
// blue controller; ghosts click one to join that team and spawn as a synth in shielded gear with guns that only hurt
// other players. Carry the enemy's flag to your own controller three times to win. Admins toggle it from the Secrets
// panel, or four ghosts can ready up to start a game. Control points work like king of the hill.
import { TwoHanded } from "./items/gear";
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import type { Atom } from "../engine/atom";
import type { Area } from "../engine/area";
import { Item } from "../engine/item";
import { NODROP, StatusFlag, Stat } from "../engine/mob";
import type { Mob } from "../engine/mob";
import type { Movable } from "../engine/movable";
import { registerType } from "../engine/registry";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Observer } from "./mobs/observer";
import { Machinery } from "./machinery/machinery";
import { Emitter } from "./power/supermatter";
import { Effect } from "./effects/effects";
import { Projectile } from "./combat/weapons";
import { AutomaticGun } from "./combat/guns_ballistic";
import { RechargeMagazine } from "./combat/guns_misc";
import { Trap } from "./objects/traps";
import { SecurityBarricade } from "./objects/barricades";
import { Radio } from "./radio";
import { FREQ_CTF_BLUE, FREQ_CTF_RED } from "./communications";
import { equipOutfit, registerPostEquip } from "./jobs";
import { applyPrefsToHuman } from "./preferences";
import { notifyGhosts } from "./mobs/observer";
import { messageAdmins } from "./announce";
import { keyName } from "./investigate";
import { SSticker } from "./ticker";
import { SSobj } from "../controllers/subsystems";
import { PROCESS_KILL } from "../controllers/master";
import { prompts } from "./input";
import { registerUI } from "./ui";
import { secretsHooks } from "../admin/secrets";
import { displayTimeText } from "./util";
import type { Player } from "../net/player";

enum Team {
  White = "White",
  Red = "Red",
  Blue = "Blue",
}
/** 20 seconds */
const FLAG_RETURN_TIME = 20000;
/** 5 seconds */
const INSTAGIB_RESPAWN = 5000;
/** 15 seconds */
const DEFAULT_RESPAWN = 15000;
const AMMO_DROP_LIFETIME = 30000;
const CTF_REQUIRED_PLAYERS = 4;

/** to_chat() everyone with a client standing in a CTF area */
function tellArena(html: string) {
  for (const p of world.players) if (p.mob?.getTurf()?.area?.isType("/area/ctf")) p.toChat(html);
}
/** The CTF controllers in GLOB.machines */
const controllers = () => [...world.atoms.values()].filter((a): a is CtfController => a instanceof CtfController && !a.destroyed);

/** is_ctf_target(): barriers and players in the CTF hardsuit */
export function isCtfTarget(target: Atom | null): boolean {
  let out = false;
  if (target?.isType("/obj/structure/barricade/security/ctf")) out = true;
  if (target instanceof Human && target.slots.wear_suit?.isType("/obj/item/clothing/suit/space/hardsuit/shielded/ctf")) out = true;
  return out;
}

// ---- the flags ----
export class CtfFlag extends TwoHanded {
  override type = "/obj/item/twohanded/ctf";
  team: string = Team.White;
  resetCooldown = 0;
  anyoneCanPickup = true;
  reset: Atom | null = null;
  resetPath = "/obj/effect/ctf/flag_reset";
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/twohanded/ctf/red")) {
      this.team = Team.Red;
      this.resetPath = "/obj/effect/ctf/flag_reset/red";
    } else if (this.isType("/obj/item/twohanded/ctf/blue")) {
      this.team = Team.Blue;
      this.resetPath = "/obj/effect/ctf/flag_reset/blue";
    }
    if (!this.reset) this.reset = world.spawn(this.resetPath, this.getTurf());
  }
  override destroy() {
    this.reset?.qdel();
    this.reset = null;
    SSobj.processing.delete(this);
    super.destroy();
  }
  /** process(): back to base once its time on the floor is up. Not from someone's hands */
  process() {
    if (isCtfTarget(this.loc)) return PROCESS_KILL;
    if (world.time > this.resetCooldown) {
      this.forceMove(this.reset?.getTurf() ?? null);
      tellArena(`<span class='userdanger'>The ${e(this.name)} has been returned to base!</span>`);
      SSobj.processing.delete(this);
    }
    return undefined;
  }
  override attackHand(user: Mob) {
    if (!isCtfTarget(user) && !this.anyoneCanPickup) {
      user.toChat("<span class='warning'>Non-players shouldn't be moving the flag!</span>");
      return true;
    }
    if (user.faction.includes(this.team)) {
      user.toChat("<span class='warning'>You can't move your own flag!</span>");
      return true;
    }
    if (this.loc === user && !user.dropItem(this)) return true;
    this.anchored = false;
    this.pickup(user);
    if (!user.putInActiveHand(this)) {
      this.dropped(user);
      return true;
    }
    user.anchored = true;
    user.statusFlags &= ~StatusFlag.CanPush;
    tellArena(`<span class='userdanger'>The ${e(this.name)} has been taken!</span>`);
    SSobj.processing.delete(this);
    // ..(): /obj/item/attack_hand finds it in the hand, takes it out (dropped() runs) and puts it back
    if (this.anchored) return true;
    if (this.loc === user && !user.unequip(this)) return true;
    this.pickup(user);
    if (!user.putInActiveHand(this)) user.dropItem(this);
    return true;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.anchored = false;
    user.statusFlags |= StatusFlag.CanPush;
    this.resetCooldown = world.time + FLAG_RETURN_TIME;
    SSobj.processing.add(this);
    tellArena(`<span class='userdanger'>The ${e(this.name)} has been dropped!</span>`);
    this.anchored = true;
  }
}
registerType("/obj/item/twohanded/ctf", CtfFlag);

// ---- the controllers ----
const peopleWhoWantToPlay = new Set<string>();
/** static arena_reset */
let arenaReset = false;

export class CtfController extends Machinery {
  override type = "/obj/machinery/capture_the_flag";
  team: string = Team.White;
  teamSpan = "";
  // Capture the Flag scoring
  points = 0;
  pointsToWin = 3;
  respawnCooldown = DEFAULT_RESPAWN;
  // Capture Point/King of the Hill scoring
  controlPoints = 0;
  controlPointsToWin = 180;
  teamMembers: string[] = [];
  spawnedMobs: Living[] = [];
  recentlyDeadUserkeys: string[] = [];
  ctfEnabled = false;
  ctfGear = "/datum/outfit/ctf";
  instagibGear = "/datum/outfit/ctf/instagib";
  deadBarricades: Atom[] = [];
  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/capture_the_flag/red")) {
      this.team = Team.Red;
      this.teamSpan = "redteamradio";
      this.ctfGear = "/datum/outfit/ctf/red";
      this.instagibGear = "/datum/outfit/ctf/red/instagib";
    } else if (this.isType("/obj/machinery/capture_the_flag/blue")) {
      this.team = Team.Blue;
      this.teamSpan = "blueteamradio";
      this.ctfGear = "/datum/outfit/ctf/blue";
      this.instagibGear = "/datum/outfit/ctf/blue/instagib";
    }
  }
  /** initial(ctf_gear) */
  private initialGear() {
    return this.isType("/obj/machinery/capture_the_flag/red") ? "/datum/outfit/ctf/red" : this.isType("/obj/machinery/capture_the_flag/blue") ? "/datum/outfit/ctf/blue" : "/datum/outfit/ctf";
  }
  /** process(): anyone in crit is reaped, everyone else heals a little */
  override process() {
    for (const M of [...this.spawnedMobs]) {
      if (M.destroyed) {
        this.spawnedMobs.splice(this.spawnedMobs.indexOf(M), 1);
        continue;
      }
      if (M.inCritical() || M.stat === Stat.Dead) this.ctfDustOld(M);
      else {
        // The chances that you've been hit with no shield but not instantly critted are low, but have some healing
        M.adjustBruteLoss(-5);
        M.adjustFireLoss(-5);
      }
    }
    return undefined;
  }
  /** attack_ghost(): join this team, or ready up to start a game */
  override attackGhost(user: Mob) {
    void this.ghostJoin(user);
    return true;
  }
  private async ghostJoin(user: Mob) {
    const client = [...world.players].find((pl) => pl.mob === user);
    if (!this.ctfEnabled) {
      if (client?.isAdmin()) {
        const response = await prompts.alert(user, "Enable CTF?", "CTF", ["Yes", "No"]);
        if (response === "Yes") toggleAllCtf(user);
        return;
      }
      if (user.userkey && !peopleWhoWantToPlay.has(user.userkey)) peopleWhoWantToPlay.add(user.userkey);
      const num = peopleWhoWantToPlay.size;
      const remaining = CTF_REQUIRED_PLAYERS - num;
      if (remaining <= 0) {
        peopleWhoWantToPlay.clear();
        toggleAllCtf(null);
      } else user.toChat(`<span class='notice'>CTF has been requested. ${num}/${CTF_REQUIRED_PLAYERS} have readied up.</span>`);
      return;
    }
    if (!SSticker.hasRoundStarted()) return;
    const userkey = user.userkey ?? "";
    if (this.teamMembers.includes(userkey)) {
      if (this.recentlyDeadUserkeys.includes(userkey)) {
        user.toChat(`<span class='warning'>It must be more than ${displayTimeText(this.respawnCooldown)} from your last death to respawn!</span>`);
        return;
      }
      const current = user.mind?.current;
      if (current) this.ctfDustOld(current);
      if (client) this.spawnTeamMember(client);
      return;
    }
    for (const CTF of controllers()) {
      if (CTF === this || !CTF.ctfEnabled) continue;
      if (CTF.teamMembers.includes(userkey)) {
        user.toChat("<span class='warning'>No switching teams while the round is going!</span>");
        return;
      }
      if (CTF.teamMembers.length < this.teamMembers.length) {
        user.toChat(`<span class='warning'>${this.team} has more team members than ${CTF.team}! Try joining ${CTF.team} team to even things up.</span>`);
        return;
      }
    }
    if (!this.teamMembers.includes(userkey)) this.teamMembers.push(userkey);
    const current = user.mind?.current;
    if (current) this.ctfDustOld(current);
    if (client) this.spawnTeamMember(client);
  }
  /** ctf_dust_old(): a team member's old body leaves an ammo pickup and starts the respawn wait */
  ctfDustOld(body: Mob) {
    if (!(body instanceof Living) || !body.faction.includes(this.team)) return;
    world.spawn("/obj/effect/ctf/ammo", body.getTurf());
    const userkey = body.userkey ?? "";
    this.recentlyDeadUserkeys.push(userkey);
    this.addTimer(() => this.clearCooldown(userkey), this.respawnCooldown);
    body.dust();
  }
  /** clear_cooldown(): -= takes out the first one */
  clearCooldown(userkey: string) {
    const i = this.recentlyDeadUserkeys.indexOf(userkey);
    if (i >= 0) this.recentlyDeadUserkeys.splice(i, 1);
  }
  /** spawn_team_member(): a synth with the player's preferences, in the team's gear */
  spawnTeamMember(newTeamMember: Player) {
    const M = world.spawn<Human>("/mob/living/carbon/human", this.getTurf());
    applyPrefsToHuman(M, newTeamMember);
    M.setSpecies("/datum/species/synth");
    newTeamMember.setMob(M);
    M.faction.push(this.team);
    equipOutfit(M, this.ctfGear);
    this.spawnedMobs.push(M);
  }
  /** Topic(): the join link in the ghost notice */
  topicJoin(usr: Mob) {
    if (usr instanceof Observer) this.attackGhost(usr);
  }
  /** attackby(): only flags, and never the parent's */
  override attackBy(I: Item, user: Mob) {
    if (I instanceof CtfFlag) {
      const flag = I;
      if (flag.team !== this.team) {
        user.unequip(flag);
        flag.forceMove(flag.reset?.getTurf() ?? null);
        this.points++;
        tellArena(`<span class='userdanger ${this.teamSpan}'>${e(user.realName)} has captured the ${e(flag.name)}, scoring a point for ${this.team} team! They now have ${this.points}/${this.pointsToWin} points!</span>`);
      }
      if (this.points >= this.pointsToWin) this.victory();
    }
    return true;
  }
  victory() {
    for (const M of [...world.mobs]) {
      if (!M.getTurf()?.area?.isType("/area/ctf")) continue;
      M.toChat(`<span class='narsie ${this.teamSpan}'>${this.team} team wins!</span>`);
      M.toChat("<span class='userdanger'>Teams have been cleared. Click on the machines to vote to begin another round.</span>");
      for (const W of [...M.contents]) if (W instanceof CtfFlag) M.dropItem(W);
      if (M instanceof Living) M.dust();
    }
    for (const control of [...world.atoms.values()]) {
      if (!(control instanceof ControlPoint)) continue;
      control.iconState = "dominator";
      control.controlling = null;
    }
    for (const CTF of controllers()) {
      if (!CTF.ctfEnabled) continue;
      CTF.points = 0;
      CTF.controlPoints = 0;
      CTF.ctfEnabled = false;
      CTF.teamMembers = [];
      arenaReset = false;
    }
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
    for (const D of this.deadBarricades) if (D instanceof DeadBarricade) D.respawn();
    this.deadBarricades = [];
    const link = `<a href='#' data-action='ui' data-ui='ctf' data-act='join' data-ctf='${this.id}'>(Click to join the ${this.team} team!)</a> or click on the controller directly!`;
    notifyGhosts(`${e(this.name)} has been activated!`, { enterLink: link, source: this, action: "attack" });
    if (!arenaReset) {
      this.resetTheArena();
      arenaReset = true;
    }
  }
  /** reset_the_arena(): checks the area itself for being an area, so it skips everything and does nothing */
  resetTheArena() {}
  /** stop_ctf(): get_area(A) == A always, so team members are dusted wherever they are */
  stopCtf() {
    this.ctfEnabled = false;
    arenaReset = false;
    for (const M of [...world.mobs]) if (M.userkey && this.teamMembers.includes(M.userkey) && M instanceof Living) M.dust();
    this.teamMembers = [];
    this.spawnedMobs = [];
    this.recentlyDeadUserkeys = [];
  }
  /** instagib_mode(): nothing calls it */
  instagibMode() {
    for (const CTF of controllers()) {
      if (!CTF.ctfEnabled) continue;
      CTF.ctfGear = CTF.instagibGear;
      CTF.respawnCooldown = INSTAGIB_RESPAWN;
    }
  }
  /** normal_mode(): every controller gets this one's initial gear. Nothing calls it */
  normalMode() {
    for (const CTF of controllers()) {
      if (!CTF.ctfEnabled) continue;
      CTF.ctfGear = this.initialGear();
      CTF.respawnCooldown = DEFAULT_RESPAWN;
    }
  }
}
registerType("/obj/machinery/capture_the_flag", CtfController);

registerUI("ctf", (p, action, params) => {
  if (action !== "join" || !p.mob) return;
  const CTF = world.atoms.get(Number(params.ctf));
  if (CTF instanceof CtfController) CTF.topicJoin(p.mob);
});

/** toggle_all_ctf(): the emitters in the last controller's area follow it */
export function toggleAllCtf(user: Mob | null) {
  let ctfEnabled = false;
  let A: Area | null = null;
  for (const CTF of controllers()) {
    ctfEnabled = CTF.toggleCtf();
    A = CTF.getTurf()?.area ?? null;
  }
  if (A) for (const t of A.turfs) for (const E of t.contents) if (E instanceof Emitter) E.active = ctfEnabled;
  messageAdmins(`${keyName(user)} has ${ctfEnabled ? "enabled" : "disabled"} CTF!`);
  notifyGhosts(`CTF has been ${ctfEnabled ? "enabled" : "disabled"}!`, { sound: "sound/effects/ghost2.ogg" });
  return ctfEnabled;
}
secretsHooks.toggleCtf = (p) => void toggleAllCtf(p.mob);

// ---- the guns: they only hurt CTF targets, and vanish once dropped on the floor ----
/** floor_vanish() */
function floorVanish(I: Item) {
  if (I.loc?.isTurf()) I.qdel();
}
class CtfDeagle extends AutomaticGun {
  override type = "/obj/item/gun/ballistic/automatic/pistol/deagle/ctf";
  override dropped(user: Mob) {
    super.dropped(user);
    this.addTimer(() => floorVanish(this), 100);
  }
}
registerType("/obj/item/gun/ballistic/automatic/pistol/deagle/ctf", CtfDeagle);
class CtfLaserRifle extends AutomaticGun {
  override type = "/obj/item/gun/ballistic/automatic/laser/ctf";
  override dropped(user: Mob) {
    super.dropped(user);
    this.addTimer(() => floorVanish(this), 100);
  }
}
registerType("/obj/item/gun/ballistic/automatic/laser/ctf", CtfLaserRifle);
class CtfMagazine extends RechargeMagazine {
  override type = "/obj/item/ammo_box/magazine/recharge/ctf";
  override dropped(user: Mob) {
    super.dropped(user);
    this.addTimer(() => floorVanish(this), 100);
  }
}
registerType("/obj/item/ammo_box/magazine/recharge/ctf", CtfMagazine);

/** /obj/item/projectile/bullet/ctf: sixty to a target, and the damage stays once set */
export class CtfBullet extends Projectile {
  override type = "/obj/item/projectile/bullet/ctf";
  override prehit(target: Atom) {
    if (isCtfTarget(target)) this.damage = 60;
    return super.prehit(target);
  }
}
registerType("/obj/item/projectile/bullet/ctf", CtfBullet);
/** /obj/item/projectile/beam/ctf: a hundred and fifty to a target */
export class CtfBeam extends Projectile {
  override type = "/obj/item/projectile/beam/ctf";
  override prehit(target: Atom) {
    if (isCtfTarget(target)) this.damage = 150;
    return super.prehit(target);
  }
}
registerType("/obj/item/projectile/beam/ctf", CtfBeam);

// ---- the outfits ----
/** /datum/outfit/ctf/post_equip(): the ID gets the name, and the ID and clothes can't come off */
function ctfPostEquip(H: Human, visualsOnly: boolean) {
  if (visualsOnly) return;
  const W = H.slots.wear_id as (Item & { registeredName?: string | null; updateLabel?(): void }) | null;
  const noDrops: (Item | null | undefined)[] = [W];
  W!.registeredName = H.realName;
  W!.updateLabel?.();
  noDrops.push(H.slots.wear_suit, H.slots.gloves, H.slots.shoes, H.slots.w_uniform, H.slots.ears);
  for (const I of noDrops) if (I) I.itemFlags |= NODROP;
}
/** The red and blue post_equip(): the team channel, locked, and no stuns */
function teamPostEquip(frequency: number) {
  return (H: Human, visualsOnly: boolean) => {
    ctfPostEquip(H, visualsOnly);
    const R = H.slots.ears as Radio;
    R.setFrequency(frequency);
    R.freqlock = true;
    R.independent = true;
    H.species.stunmod = 0;
  };
}
registerPostEquip("/datum/outfit/ctf", ctfPostEquip);
registerPostEquip("/datum/outfit/ctf/red", teamPostEquip(FREQ_CTF_RED));
registerPostEquip("/datum/outfit/ctf/blue", teamPostEquip(FREQ_CTF_BLUE));

// ---- spawn protection ----
export class CtfTrap extends Trap {
  override type = "/obj/structure/trap/ctf";
  team: string = Team.White;
  override initialize() {
    super.initialize();
    this.timeBetweenTriggers = 100;
    this.team = this.isType("/obj/structure/trap/ctf/red") ? Team.Red : this.isType("/obj/structure/trap/ctf/blue") ? Team.Blue : Team.White;
  }
  override examine() {
    return [];
  }
  override trapEffect(L: Living) {
    if (!isCtfTarget(L)) return;
    if (!L.faction.includes(this.team)) {
      L.toChat("<span class='danger'><B>Stay out of the enemy spawn!</B></span>");
      L.death();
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

/** /obj/effect/ctf/dead_barricade: every controller remembers it, to put the barrier back */
export class DeadBarricade extends Effect {
  override type = "/obj/effect/ctf/dead_barricade";
  override initialize() {
    super.initialize();
    for (const CTF of controllers()) CTF.deadBarricades.push(this);
  }
  respawn() {
    if (this.destroyed) return;
    world.spawn("/obj/structure/barricade/security/ctf", this.getTurf());
    this.qdel();
  }
}
registerType("/obj/effect/ctf/dead_barricade", DeadBarricade);

/** /obj/effect/ctf/ammo: walk into one to get your gear back */
export class CtfAmmo extends Effect {
  override type = "/obj/effect/ctf/ammo";
  override initialize() {
    super.initialize();
    this.addTimer(() => this.qdel(), AMMO_DROP_LIFETIME);
  }
  override crossed(AM: Movable) {
    this.reload(AM);
  }
  override bump(AM: Atom) {
    this.reload(AM);
    return false;
  }
  override bumpedBy(AM: Movable) {
    this.reload(AM);
  }
  reload(M: Atom) {
    if (!(M instanceof Human)) return;
    for (const CTF of controllers()) {
      if (!CTF.spawnedMobs.includes(M)) continue;
      for (const G of [...M.contents]) if (G.isType("/obj/item/gun")) G.qdel();
      equipOutfit(M, CTF.ctfGear);
      M.toChat("<span class='notice'>Ammunition reloaded!</span>");
      M.playSound("sound/weapons/shotgunpump.ogg", 50, true, -1);
      this.qdel();
      break;
    }
  }
}
registerType("/obj/effect/ctf/ammo", CtfAmmo);

// ---- control points ----
export class ControlPoint extends Machinery {
  override type = "/obj/machinery/control_point";
  controlling: CtfController | null = null;
  team = "none";
  pointRate = 1;
  override process() {
    const c = this.controlling;
    if (c) {
      c.controlPoints += this.pointRate;
      if (c.controlPoints >= c.controlPointsToWin) c.victory();
    }
    return undefined;
  }
  /** attackby(mob/user, params): the item lands in `user`, and do_after() on an item is a runtime */
  override attackBy(_I: Item, _user: Mob) {
    return true;
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    void this.capture(user);
    return true;
  }
  async capture(user: Mob) {
    if (!(await user.doAfter(3000, this))) return;
    for (const CTF of controllers()) {
      if (!CTF.ctfEnabled || !user.userkey || !CTF.teamMembers.includes(user.userkey)) continue;
      this.controlling = CTF;
      this.iconState = `dominator-${CTF.team}`;
      tellArena(`<span class='userdanger'>${e(user.realName)} has captured the ${e(this.name)}, claiming it for ${CTF.team}! Go take it back!</span>`);
      break;
    }
  }
}
registerType("/obj/machinery/control_point", ControlPoint);

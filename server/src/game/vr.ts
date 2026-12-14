// Virtual reality. The original game compiles only part of it: the VR areas (game/area/areas/away_content.dm), the
// murderdome (awaymissions/mission_code/murderdome.dm), the VR outfits (clothing/outfits/vr.dm) and the virtual body's
// suicide override (client/verbs/suicide.dm, in mobs/suicide.ts). The sleeper, the virtual body, the spawn landmarks
// and the clean master live in modules/VR, which the original's .dme leaves out, and the virtual_reality config flag
// loads a hub map that doesn't exist. Those parts are ported from that source as an addition: climb into a VR sleeper
// and you're moved into a copy of yourself at a VR spawn landmark; quitting, dying or the real body passing out sends
// you back, and an emagged sleeper makes death in VR real.
import { world } from "../engine/world";
import { escapeHtml as e, INVISIBILITY_ABSTRACT } from "../engine/atom";
import type { Atom } from "../engine/atom";
import { Mob, Stat } from "../engine/mob";
import type { Item } from "../engine/item";
import { NODECONSTRUCT_1 } from "../engine/obj";
import { registerType } from "../engine/registry";
import { Trait } from "../engine/traits";
import { resolvedVars } from "../engine/typetree";
import type { Area } from "../engine/area";
import { Carbon, Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Machinery } from "./machinery/machinery";
import { equipOutfit, registerPostEquip, registerPreEquip } from "./jobs";
import { allStationAccess } from "./access";
import { closeUIFor, type UIHost } from "./ui";
import { doSparks, Effect, Landmark } from "./effects/effects";
import { SecurityBarricade } from "./objects/barricades";
import { mindInitialize, setUserkey, type Mind } from "./mind";
import { getDNA, updateappearance } from "./genetics/dna";
import { spawnUplinkDevice } from "./uplink/uplink";
import { equipInOneOfSlots, SLOT_IN_BACKPACK } from "./items/storage";
import { Implant } from "./items/implants";
import { SpecialRole } from "./antag/roles";
import { warn } from "../log";
import { pick } from "./util";

/** VR_ZONE_TRAIT: the pacifism a VR area gives */
const VR_ZONE_TRAIT = "vr_zone_trait";
const VR_OUTFIT = "/datum/outfit/vr";
const DEFAULT_CATEGORY = "default";
/** 3 MINUTES */
const CLEAN_INTERVAL = 1800;

// ---- the outfits (clothing/outfits/vr.dm) ----

/** /datum/outfit/vr/pre_equip(): species/before_equip_job(null, H). Only plasmamen have one, and it reads the null job's
 * title, so the original runtimes and a plasmaman is never dressed */
registerPreEquip(VR_OUTFIT, (H) => (H.speciesId === "plasmaman" ? false : undefined));

/** /datum/outfit/vr/post_equip(): every station access on the ID */
function postEquipVr(H: Human) {
  const id = H.slots.wear_id as (Item & { access?: number[] }) | null;
  if (id?.isType("/obj/item/card/id") && id.access) id.access = [...new Set([...id.access, ...allStationAccess()])];
}
registerPostEquip(VR_OUTFIT, postEquipVr);

/** /datum/outfit/vr/syndicate/post_equip(): a restricted nuclear uplink with 80 telecrystals, the operatives' implants
 * and the syndicate faction */
registerPostEquip("/datum/outfit/vr/syndicate", (H) => {
  postEquipVr(H);
  const U = spawnUplinkDevice("/obj/item/uplink/nuclear_restricted", H, H.userkey, 80);
  equipInOneOfSlots(H, U, [["backpack", SLOT_IN_BACKPACK]]);
  for (const path of ["/obj/item/implant/weapons_auth", "/obj/item/implant/explosive"]) world.spawn<Implant>(path, H).implant(H, null, true);
  if (!H.faction.includes(SpecialRole.Syndicate)) H.faction.push(SpecialRole.Syndicate);
  H.updateIcon();
});

// ---- the virtual body (modules/VR/vr_human.dm) ----

/** /mob/living/carbon/human/virtual_reality */
export class VirtualHuman extends Human {
  override type = "/mob/living/carbon/human/virtual_reality";
  /** real_mind: where is my mind */
  realMind: Mind | null = null;
  vrSleeper: VrSleeper | null = null;

  override initialize() {
    super.initialize();
    this.addAction({ id: "quit_vr", name: "Quit Virtual Reality", icon: "icons/mob/actions/actions_vr", state: "logout", use: () => this.revertToReality(false) });
    this.checkArea();
  }

  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    this.checkArea();
  }

  override death(gibbed = false) {
    this.revertToReality();
    super.death(gibbed);
  }

  override destroy() {
    this.revertToReality();
    super.destroy();
  }

  /** Life(): back to reality as soon as the real body isn't conscious */
  override life(seconds: number) {
    super.life(seconds);
    if (!this.realMind) return;
    const realMe = this.realMind.current;
    if (realMe instanceof Living && realMe.stat === Stat.Conscious) return;
    this.revertToReality(false);
  }

  /** ghostize(): a body still tied to a mind or a sleeper never leaves a ghost */
  override ghostize(canReenter = true): Mob | null {
    if (!this.realMind && !this.vrSleeper) return super.ghostize(canReenter);
    warn("Ghostize was called on a virtual reality mob");
    return null;
  }

  /** check_area(): pacifist zones, and zones that dust anyone who breaks out of bounds */
  private checkArea() {
    const A = this.getTurf()?.area as Area | undefined;
    if (!A?.isType("/area/awaymission/vr")) return;
    const v = resolvedVars(A.type);
    if (v.death) {
      this.toChat("<span class='userdanger'>It is unwise to attempt to break Virtual Reality.</span>");
      this.playSound("sound/effects/supermatter.ogg", 50, true);
      this.dust();
      return;
    }
    if (v.pacifist && !this.traits.hasFrom(Trait.Pacifism, VR_ZONE_TRAIT)) {
      this.traits.add(Trait.Pacifism, VR_ZONE_TRAIT);
      this.toChat("<span class='notice'>You feel like your ability to fight other living beings is being suppressed.</span>");
    } else if (!v.pacifist && this.traits.hasFrom(Trait.Pacifism, VR_ZONE_TRAIT)) {
      this.traits.delete(Trait.Pacifism, VR_ZONE_TRAIT);
      this.toChat("<span class='notice'>You feel that your ability to fight is no longer being suppressed.</span>");
    }
  }

  /** revert_to_reality(): the player goes back to the real body, which dies too if the sleeper's been emagged */
  revertToReality(deathchecks = true) {
    if (this.realMind && this.mind) {
      const real = this.realMind.current;
      // The original runtimes on a mind with no body
      if (!real) return;
      const userkey = this.userkey;
      setUserkey(real, userkey);
      if (userkey) this.userkey = null;
      real.client?.sendSound({ file: "", volume: 0, channel: "heartbeat", stop: true });
      if (deathchecks && this.vrSleeper?.youDieInTheGameYouDieForReal) {
        real.toChat("<span class='warning'>You feel everything fading away...</span>");
        real.death(false);
      }
    }
    if (deathchecks && this.vrSleeper) {
      this.vrSleeper.vrHuman = null;
      this.vrSleeper = null;
    }
    if (!this.realMind && !this.vrSleeper) this.ghostize();
    this.realMind = null;
  }
}
registerType("/mob/living/carbon/human/virtual_reality", VirtualHuman);

// ---- spawn points ----

/** GLOB.vr_spawnpoints: the landmarks by category */
const vrSpawnpoints = new Map<string, VrSpawn[]>();

/** /obj/effect/landmark/vr_spawn: where the sleeper puts new avatars */
class VrSpawn extends Landmark {
  override type = "/obj/effect/landmark/vr_spawn";
  /** So there can be specific sleepers, like a basketball VR sleeper */
  vrCategory = DEFAULT_CATEGORY;
  vrOutfit = VR_OUTFIT;

  override initialize() {
    super.initialize();
    const list = vrSpawnpoints.get(this.vrCategory) ?? [];
    list.push(this);
    vrSpawnpoints.set(this.vrCategory, list);
  }

  override destroy() {
    const list = vrSpawnpoints.get(this.vrCategory);
    if (list?.includes(this)) list.splice(list.indexOf(this), 1);
    if (list && !list.length) vrSpawnpoints.delete(this.vrCategory);
    super.destroy();
  }
}
class VrSpawnTeam1 extends VrSpawn {
  override type = "/obj/effect/landmark/vr_spawn/team_1";
  override vrCategory = "team_1";
}
class VrSpawnTeam2 extends VrSpawn {
  override type = "/obj/effect/landmark/vr_spawn/team_2";
  override vrCategory = "team_2";
}
class VrSpawnAdmin extends VrSpawn {
  override type = "/obj/effect/landmark/vr_spawn/admin";
  override vrCategory = "event";
}
/** Multiple missions use syndicate gear */
class VrSpawnSyndicate extends VrSpawn {
  override type = "/obj/effect/landmark/vr_spawn/syndicate";
  override vrOutfit = "/datum/outfit/vr/syndicate";
}
registerType("/obj/effect/landmark/vr_spawn", VrSpawn);
registerType("/obj/effect/landmark/vr_spawn/team_1", VrSpawnTeam1);
registerType("/obj/effect/landmark/vr_spawn/team_2", VrSpawnTeam2);
registerType("/obj/effect/landmark/vr_spawn/admin", VrSpawnAdmin);
registerType("/obj/effect/landmark/vr_spawn/syndicate", VrSpawnSyndicate);

// ---- the sleeper (modules/VR/vr_sleeper.dm) ----

enum SleeperAction {
  Connect = "vr_connect",
  DeleteAvatar = "delete_avatar",
  ToggleOpen = "toggle_open",
}

/** /obj/machinery/vr_sleeper: a glorified teleporter that puts you in a new human body */
export class VrSleeper extends Machinery implements UIHost {
  override type = "/obj/machinery/vr_sleeper";
  override occupantTypecache = ["/mob/living/carbon/human"];
  youDieInTheGameYouDieForReal = false;
  vrHuman: VirtualHuman | null = null;
  /** The category of spawn points to pick from */
  protected vrCategory = DEFAULT_CATEGORY;
  /** False for sleepers that always put you in the same body, or one-life games */
  protected allowCreatingVrHumans = true;
  protected onlyCurrentUserCanInteract = false;
  uiKind = "tgui_page";
  uiSize: [number, number] = [475, 340];

  override initialize() {
    // The module isn't in the typetree, so its vars are set here
    this.name = "virtual reality sleeper";
    this.desc = "A sleeper modified to alter the subconscious state of the user, allowing them to visit virtual worlds.";
    this.icon = "icons/obj/machines/sleeper.dmi";
    this.iconState = "sleeper";
    this.stateOpen = true;
    this.circuit = "/obj/item/circuitboard/machine/vr_sleeper";
    super.initialize();
    this.updateIcon();
  }

  override updateIconState() {
    this.iconState = `sleeper${this.stateOpen ? "-open" : ""}`;
  }

  /** attackby(): the panel only while shut and empty, then the wrench, prying it open and taking it apart */
  override screwdriverAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return !this.stateOpen && !this.occupant && this.defaultDeconstructionScrewdriver(user, "sleeper-o", "sleeper", I);
  }
  override wrenchAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultChangeDirectionWrench(user, I);
  }
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultPryOpen(null, I) || this.defaultDeconstructionCrowbar(user, I);
  }

  relaymove(_user: Mob) {
    this.openMachine();
  }

  containerResist(_user: Living) {
    this.openMachine();
  }

  override destroy() {
    this.openMachine();
    this.cleanupVrHuman();
    super.destroy();
  }

  /** emag_act(): death in VR becomes real */
  override emagAct(_user: Mob | null) {
    this.youDieInTheGameYouDieForReal = true;
    doSparks(2, true, this);
    this.addTimer(() => this.emagNotify(), 150);
    return true;
  }

  private emagNotify() {
    this.vrHuman?.dizzy(10);
  }

  /** open_machine(): the avatar's player comes home first */
  override openMachine(drop = true) {
    if (this.stateOpen) return;
    this.vrHuman?.revertToReality(false);
    if (this.occupant instanceof Mob) closeUIFor(this.occupant, this);
    super.openMachine(drop);
  }

  /** MouseDrop_T() */
  mouseDrop(target: Atom, user: Mob) {
    if (!(user instanceof Living)) return false;
    if (user.stat || !this.adjacent(user) || !user.adjacent(target) || !(target instanceof Carbon) || !user.isAdvancedToolUser()) return false;
    if (user.lying) return false;
    this.closeMachine(target);
    return true;
  }

  uiCanUse(user: Mob) {
    return !user.incapacitated() && (user === this.occupant || user.adjacent(this));
  }

  /** ui_data(), drawn as vr_sleeper.ract does */
  uiData(user: Mob) {
    const v = this.vrHuman && !this.vrHuman.destroyed ? this.vrHuman : null;
    const btn = (icon: string, label: string, action: SleeperAction) => `<a data-act='${action}' data-p='{}'><i class='fa fa-${icon}'></i> ${label}</a>`;
    const l: string[] = [];
    if (this.youDieInTheGameYouDieForReal) l.push("<div class='notice'>Safety restraints disabled.</div>");
    l.push("<h3>Virtual Avatar</h3><div class='statusDisplay'>");
    if (v) {
      const state = v.health > v.maxHealth / 1.5 ? "good" : v.health > v.maxHealth / 3 ? "average" : "bad";
      const pct = Math.max(0, Math.min(100, (v.health / v.maxHealth) * 100));
      const colour = state === "good" ? "#4f7529" : state === "average" ? "#cd7a0d" : "#bd2020";
      l.push(`<div><span class='statusLabel'>Name:</span> ${e(v.name)}</div>`);
      l.push(`<div><span class='statusLabel'>Status:</span> ${statusOf(v.stat)}</div>`);
      l.push(`<div><span class='statusLabel'>Health:</span> <span class='bar'><span style='display:block;height:100%;width:${pct}%;background:${colour}'></span>`);
      l.push(`<span style='position:absolute;inset:0;text-align:center;line-height:16px'>${Math.round(v.health)}/${v.maxHealth}</span></span></div>`);
    } else l.push("No Virtual Avatar detected");
    l.push("</div><h3>VR Commands</h3><div class='statusDisplay'>");
    l.push(btn(this.stateOpen ? "times" : "plus", `${this.stateOpen ? "Close" : "Open"} the VR Sleeper`, SleeperAction.ToggleOpen));
    if (user === this.occupant) l.push(btn("signal", "Connect to VR", SleeperAction.Connect));
    if (v) l.push(btn("ban", "Delete Virtual Avatar", SleeperAction.DeleteAvatar));
    l.push("</div>");
    return { html: l.join("") };
  }

  /** ui_act() */
  uiAct(user: Mob, action: string) {
    switch (action) {
      case SleeperAction.Connect:
        this.connect(user);
        return true;
      case SleeperAction.DeleteAvatar:
        if (!this.occupant || user === this.occupant) {
          if (this.vrHuman) this.cleanupVrHuman();
        } else user.toChat("<span class='warning'>The VR Sleeper's safeties prevent you from doing that.</span>");
        return true;
      case SleeperAction.ToggleOpen:
        if (this.stateOpen) this.closeMachine();
        else if (!this.occupant || user === this.occupant || !this.onlyCurrentUserCanInteract) this.openMachine();
        return true;
    }
    return false;
  }

  /** vr_connect: back into the waiting avatar, or a new one at a spawn point */
  private connect(user: Mob) {
    const occupant = this.occupant;
    if (!(occupant instanceof Human) || !occupant.mind || user !== occupant) return;
    occupant.toChat("<span class='warning'>Transferring to virtual reality...</span>");
    const v = this.vrHuman;
    if (v && v.stat === Stat.Conscious && !v.realMind) {
      closeUIFor(occupant, this);
      v.realMind = occupant instanceof VirtualHuman ? occupant.realMind : occupant.mind;
      setUserkey(v, occupant.userkey);
      occupant.userkey = null;
      v.toChat(`<span class='notice'>Transfer successful! You are now playing as ${e(v.name)} in VR!</span>`);
      return;
    }
    if (!this.allowCreatingVrHumans) {
      occupant.toChat("<span class='warning'>The virtual world does not support the creation of new virtual avatars, aborting transfer</span>");
      return;
    }
    occupant.toChat("<span class='warning'>Virtual avatar not found, attempting to create one...</span>");
    const V = this.getVrSpawnpoint();
    const T = V?.getTurf();
    if (!V || !T) {
      occupant.toChat("<span class='warning'>Virtual world misconfigured, aborting transfer</span>");
      return;
    }
    closeUIFor(occupant, this);
    // A runtime in the outfit ends the transfer there
    if (!this.buildVirtualHuman(occupant, T, V.vrOutfit)) return;
    this.vrHuman?.toChat(`<span class='notice'>Transfer successful! You are now playing as ${e(this.vrHuman.name)} in VR!</span>`);
  }

  /** get_vr_spawnpoint(): a proc so team games can override it */
  protected getVrSpawnpoint(): VrSpawn | null {
    const list = vrSpawnpoints.get(this.vrCategory);
    return list?.length ? pick(list) : null;
  }

  /** build_virtual_human(): a copy of you, in the spawn point's outfit. False where the original runtimes */
  private buildVirtualHuman(H: Human, location: Atom, outfit: string | null, transfer = true): boolean {
    this.cleanupVrHuman();
    const v = world.spawn<VirtualHuman>("/mob/living/carbon/human/virtual_reality", location);
    this.vrHuman = v;
    mindInitialize(v);
    v.vrSleeper = this;
    v.realMind = H.mind;
    getDNA(H).transferIdentity(v);
    v.name = H.name;
    v.realName = H.realName;
    v.socks = H.socks;
    v.undershirt = H.undershirt;
    v.underwear = H.underwear;
    updateappearance(v, true, true, true);
    if (outfit && !equipOutfit(v, outfit)) return false;
    if (transfer && H.mind) {
      closeUIFor(H, this);
      setUserkey(v, H.userkey);
      H.userkey = null;
    }
    return true;
  }

  /** cleanup_vr_human() */
  private cleanupVrHuman() {
    const v = this.vrHuman;
    if (!v) return;
    // So a new avatar made out of order isn't the one cleared
    v.vrSleeper = null;
    this.vrHuman = null;
    v.qdel();
  }
}

/** The status line of ui_data() */
function statusOf(stat: Stat) {
  switch (stat) {
    case Stat.Conscious:
      return "Conscious";
    case Stat.Dead:
      return "Dead";
    case Stat.Unconscious:
      return "Unconscious";
    case Stat.SoftCrit:
      return "Barely Conscious";
    default:
      return "";
  }
}

/** /obj/machinery/vr_sleeper/hugbox: only the one inside can open it, and it can't be emagged or taken apart */
class HugboxVrSleeper extends VrSleeper {
  override type = "/obj/machinery/vr_sleeper/hugbox";
  protected override onlyCurrentUserCanInteract = true;

  override initialize() {
    super.initialize();
    this.desc = "A sleeper modified to alter the subconscious state of the user, allowing them to visit virtual worlds. Seems slightly more secure.";
    this.flags1 |= NODECONSTRUCT_1;
  }

  override emagAct(_user: Mob | null) {
    return false;
  }
}
registerType("/obj/machinery/vr_sleeper", VrSleeper);
registerType("/obj/machinery/vr_sleeper/hugbox", HugboxVrSleeper);

/** /obj/effect/vr_clean_master: keeps the VR area it's in fairly clean */
class VrCleanMaster extends Effect {
  override type = "/obj/effect/vr_clean_master";
  private vrArea: Area | null = null;

  override initialize() {
    this.icon = "icons/mob/screen_gen.dmi";
    this.iconState = "x2";
    this.color = "#00FF00";
    super.initialize();
    this.invisibility = INVISIBILITY_ABSTRACT;
    this.vrArea = this.getTurf()?.area ?? null;
    this.addTimer(() => this.cleanUp(), CLEAN_INTERVAL);
  }

  private cleanUp() {
    if (!this.vrArea) return;
    for (const t of this.vrArea.turfs) {
      for (const c of [...t.contents]) {
        if (c.isType("/obj/item/ammo_casing") || c.isType("/obj/effect/decal/cleanable")) c.qdel();
        else if (c instanceof VirtualHuman && c.stat === Stat.Dead && !c.vrSleeper && !c.realMind) c.qdel();
      }
    }
    this.addTimer(() => this.cleanUp(), CLEAN_INTERVAL);
  }
}
registerType("/obj/effect/vr_clean_master", VrCleanMaster);

// ---- the murderdome's respawning barriers (murderdome.dm) ----

/** /obj/structure/barricade/security/murderdome */
class MurderdomeBarricade extends SecurityBarricade {
  override type = "/obj/structure/barricade/security/murderdome";
  override makeDebris() {
    world.spawn("/obj/effect/murderdome/dead_barricade", this.getTurf());
  }
}
registerType("/obj/structure/barricade/security/murderdome", MurderdomeBarricade);

/** /obj/effect/murderdome/dead_barricade: comes back three minutes later */
class DeadBarricade extends Effect {
  override type = "/obj/effect/murderdome/dead_barricade";

  override initialize() {
    super.initialize();
    this.addTimer(() => this.respawn(), 1800);
  }

  private respawn() {
    if (this.destroyed) return;
    world.spawn("/obj/structure/barricade/security/murderdome", this.getTurf());
    this.qdel();
  }
}
registerType("/obj/effect/murderdome/dead_barricade", DeadBarricade);

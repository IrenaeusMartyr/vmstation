// Virtual reality, from modules/VR (vr_sleeper.dm, vr_human.dm), outfits/vr.dm and the murderdome barricades.
// Climb into a VR sleeper and you're moved into a virtual body at a VR spawn landmark; quitting, dying or the real
// body waking up sends you back. An emagged sleeper means dying in the game kills you for real. VR areas can make
// everyone a pacifist, or dust anyone who breaks out of bounds. There are no VR maps in the original game; admins
// place the sleepers and spawn landmarks.
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import type { Atom } from "../engine/atom";
import { Mob, Stat } from "../engine/mob";
import type { Item } from "../engine/item";
import { registerType } from "../engine/registry";
import { Trait } from "../engine/traits";
import { resolvedVars } from "../engine/typetree";
import { Carbon, Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Machinery } from "./machinery/machinery";
import { equipOutfit } from "./jobs";
import { allStationAccess } from "./access";
import { registerUI } from "./ui";
import { doSparks } from "./effects/effects";
import { SecurityBarricade } from "./objects/barricades";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { pick } from "./util";

// ---- the virtual body ----
export class VirtualHuman extends Human {
  override type = "/mob/living/carbon/human/virtual_reality";
  /** real_mind: the player and the body they left in the sleeper */
  realBody: Human | null = null;
  sleeper: VrSleeper | null = null;
  vrPacifist = false;
  override initialize() {
    super.initialize();
    this.addAction({ id: "quit_vr", name: "Quit Virtual Reality", icon: "icons/mob/actions/actions_vr", state: "logout", use: () => this.revertToReality(false) });
    this.addTimer(() => this.checkArea(), 1);
    this.addTimer(() => this.watchRealBody(), 20);
  }
  /** Life(): the real body passing out pulls you back */
  watchRealBody() {
    if (this.destroyed) return;
    const real = this.realBody;
    if (real && (real.destroyed || real.stat !== Stat.Conscious)) this.revertToReality(false);
    this.addTimer(() => this.watchRealBody(), 20);
  }
  /** check_area(): pacifist zones and out-of-bounds zones */
  checkArea() {
    const area = this.getTurf()?.area;
    if (!area || !area.isType("/area/awaymission/vr")) return;
    const v = resolvedVars(area.type);
    if (v.death === true || v.death === 1) {
      this.toChat("<span class='userdanger'>It is unwise to attempt to break Virtual Reality.</span>");
      this.playSound("sound/effects/supermatter.ogg", 50, true);
      this.dust();
      return;
    }
    const pacifist = v.pacifist === undefined ? true : v.pacifist === true || v.pacifist === 1;
    if (pacifist && !this.vrPacifist) {
      this.vrPacifist = true;
      this.traits.add(Trait.Pacifism);
      this.toChat("<span class='notice'>You feel like your ability to fight other living beings is being suppressed.</span>");
    } else if (!pacifist && this.vrPacifist) {
      this.vrPacifist = false;
      this.traits.delete(Trait.Pacifism);
      this.toChat("<span class='notice'>You feel that your ability to fight is no longer being suppressed.</span>");
    }
  }
  override death(gibbed = false) {
    this.revertToReality();
    super.death(gibbed);
  }
  override destroy() {
    this.revertToReality();
    super.destroy();
  }
  /** revert_to_reality(): back into the real body, and if the sleeper's been emagged, die there too */
  revertToReality(deathchecks = true) {
    const real = this.realBody;
    const player = [...world.players].find((p) => p.mob === this);
    if (real && !real.destroyed && player) {
      player.setMob(real);
      this.ckey = null;
      if (deathchecks && this.sleeper?.youDieInTheGameYouDieForReal) {
        real.toChat("<span class='warning'>You feel everything fading away...</span>");
        real.death();
      }
    }
    if (deathchecks && this.sleeper) {
      this.sleeper.vrHuman = null;
      this.sleeper = null;
    }
    this.realBody = null;
  }
}
registerType("/mob/living/carbon/human/virtual_reality", VirtualHuman);
world.events.on("mobMoved", (m: Mob) => {
  if (m instanceof VirtualHuman) m.checkArea();
});

// ---- spawn points ----
function vrSpawnpoints(category: string) {
  return [...world.atoms.values()].filter((a) => a.isType("/obj/effect/landmark/vr_spawn") && String(resolvedVars(a.type).vrCategory ?? "default") === category);
}

// ---- the sleeper ----
export class VrSleeper extends Machinery {
  override type = "/obj/machinery/vr_sleeper";
  override stateOpen = true;
  override occupantTypecache = ["/mob/living/carbon/human"];
  youDieInTheGameYouDieForReal = false;
  vrHuman: VirtualHuman | null = null;
  vrCategory = "default";
  allowCreatingVrHumans = true;
  onlyCurrentUserCanInteract = false;
  override initialize() {
    super.initialize();
    this.onlyCurrentUserCanInteract = this.isType("/obj/machinery/vr_sleeper/hugbox");
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `sleeper${this.stateOpen ? "-open" : ""}`;
  }
  /** attackby(): the panel only shut and empty, then turning it, prying it open and taking it apart */
  override screwdriverAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return !this.stateOpen && !this.occupant && this.defaultDeconstructionScrewdriver(user, "sleeper-o", "sleeper", I);
  }
  override wrenchAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultChangeDirectionWrench(user, I);
  }
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultPryOpen(user, I) || this.defaultDeconstructionCrowbar(user, I);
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
  /** emag_act(): death in VR becomes real (not the hugbox's) */
  override emagAct(_user: Mob | null) {
    if (this.onlyCurrentUserCanInteract) return false;
    this.youDieInTheGameYouDieForReal = true;
    doSparks(2, this);
    this.addTimer(() => this.emagNotify(), 150);
    return true;
  }
  emagNotify() {
    if (this.vrHuman) this.vrHuman.dizzy(10);
  }
  /** open_machine(): the avatar's mind goes home first */
  override openMachine() {
    if (this.stateOpen) return;
    if (this.vrHuman) this.vrHuman.revertToReality(false);
    if (this.occupant instanceof Mob) this.occupant.client?.closeWindow?.(`vrsleeper:${this.id}`);
    super.openMachine();
  }
  /** MouseDrop_T() */
  async mouseDrop(target: Atom, user: Mob) {
    if (!(user instanceof Living)) return false;
    if (user.stat || !this.adjacent(user) || !user.adjacent(target) || !(target instanceof Carbon) || !user.isAdvancedToolUser()) return false;
    if (user.lying) return false;
    this.closeMachine(target);
    return true;
  }
  override attackHand(user: Mob) {
    this.openPanel(user);
    return true;
  }
  openPanel(user: Mob) {
    const v = this.vrHuman && !this.vrHuman.destroyed ? this.vrHuman : null;
    const status = v ? (v.stat === Stat.Conscious ? "Conscious" : v.stat === Stat.Dead ? "Dead" : v.stat === Stat.SoftCrit ? "Barely Conscious" : "Unconscious") : "";
    const link = (act: string, label: string) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify({ id: this.id }))}'>${e(label)}</a>`;
    let html = "";
    if (this.youDieInTheGameYouDieForReal) html += "<p class='bad'><b>WARNING: Safety protocols disabled. Death in VR will be fatal.</b></p>";
    html += v ? `<p><b>Virtual avatar:</b> ${e(v.name)} (${status}, ${Math.round(v.health)}/${v.maxHealth})<br>${link("delete_avatar", "Delete Virtual Avatar")}</p>` : "<p>No virtual avatar detected.</p>";
    if (user === this.occupant) html += `<p>${link("vr_connect", "Connect to VR")}</p>`;
    html += `<p>${link("toggle_open", this.stateOpen ? "Close" : "Open")}</p>`;
    user.client?.openWindow({ id: `vrsleeper:${this.id}`, kind: "browse", title: "VR Sleeper", width: 475, height: 340, data: { html } });
  }
  /** ui_act() */
  act(user: Mob, action: string) {
    if (action === "vr_connect") {
      const occ = this.occupant;
      if (!(occ instanceof Human) || user !== occ) return;
      const player = [...world.players].find((p) => p.mob === occ);
      if (!player) return;
      occ.toChat("<span class='warning'>Transferring to virtual reality...</span>");
      const v = this.vrHuman;
      if (v && !v.destroyed && v.stat === Stat.Conscious && !v.realBody) {
        v.realBody = occ instanceof VirtualHuman ? occ.realBody : occ;
        player.setMob(v);
        v.toChat(`<span class='notice'>Transfer successful! You are now playing as ${e(v.name)} in VR!</span>`);
        return;
      }
      if (!this.allowCreatingVrHumans) return occ.toChat("<span class='warning'>The virtual world does not support the creation of new virtual avatars, aborting transfer</span>");
      occ.toChat("<span class='warning'>Virtual avatar not found, attempting to create one...</span>");
      const spawn = pick(vrSpawnpoints(this.vrCategory));
      const t = spawn?.getTurf();
      if (!spawn || !t) return occ.toChat("<span class='warning'>Virtual world misconfigured, aborting transfer</span>");
      const outfit = (resolvedVars(spawn.type).vrOutfit as { $type?: string } | string | undefined) ?? "/datum/outfit/vr";
      this.buildVirtualHuman(occ, player, t, typeof outfit === "string" ? outfit : outfit.$type ?? "/datum/outfit/vr");
      this.vrHuman?.toChat(`<span class='notice'>Transfer successful! You are now playing as ${e(this.vrHuman.name)} in VR!</span>`);
    } else if (action === "delete_avatar") {
      if (!this.occupant || user === this.occupant) this.cleanupVrHuman();
      else user.toChat("<span class='warning'>The VR Sleeper's safeties prevent you from doing that.</span>");
    } else if (action === "toggle_open") {
      if (this.stateOpen) this.closeMachine();
      else if (!this.occupant || user === this.occupant || !this.onlyCurrentUserCanInteract) this.openMachine();
    }
    this.openPanel(user);
  }
  /** build_virtual_human(): a copy of you, in the VR outfit */
  buildVirtualHuman(h: Human, player: Player, at: Atom, outfit: string) {
    this.cleanupVrHuman();
    const v = world.spawn<VirtualHuman>("/mob/living/carbon/human/virtual_reality", at);
    v.sleeper = this;
    v.realBody = h instanceof VirtualHuman ? h.realBody : h;
    v.realName = v.name = h.realName;
    v.gender = h.gender;
    v.skinTone = h.skinTone;
    v.hairStyle = h.hairStyle;
    v.hairColor = h.hairColor;
    v.facialHairStyle = h.facialHairStyle;
    v.facialHairColor = h.facialHairColor;
    v.eyeColor = h.eyeColor;
    v.socks = h.socks;
    v.undershirt = h.undershirt;
    v.underwear = h.underwear;
    if (h.speciesId !== v.speciesId) v.setSpecies(h.speciesId);
    equipOutfit(v, outfit);
    // outfit/vr post_equip(): all access
    const id = v.slots.wear_id as (Atom & { access?: number[] }) | null;
    if (id?.access && outfit.startsWith("/datum/outfit/vr")) id.access = [...new Set([...id.access, ...allStationAccess()])];
    v.updateIcon();
    this.vrHuman = v;
    player.setMob(v);
  }
  cleanupVrHuman() {
    const v = this.vrHuman;
    if (!v) return;
    v.sleeper = null;
    this.vrHuman = null;
    v.qdel();
  }
}
registerType("/obj/machinery/vr_sleeper", VrSleeper);
registerUI("vrsleeper", (p, action, params) => {
  const s = world.get(Number(params.id));
  if (!(s instanceof VrSleeper) || !p.mob || (!p.mob.adjacent(s) && p.mob !== s.occupant)) return;
  s.act(p.mob, action);
});

// ---- vr_clean_master: keeps a VR area tidy every three minutes ----
world.events.on("atomSpawned", (a: Atom) => {
  if (!a.isType("/obj/effect/vr_clean_master")) return;
  const area = a.getTurf()?.area;
  const clean = () => {
    if (a.destroyed || !area) return;
    for (const t of area.turfs) for (const c of [...t.contents]) {
      if (c.isType("/obj/item/ammo_casing") || c.isType("/obj/effect/decal/cleanable")) c.qdel();
      else if (c instanceof VirtualHuman && c.stat === Stat.Dead && !c.sleeper && !c.realBody) c.qdel();
    }
    a.addTimer(clean, 1800);
  };
  a.addTimer(clean, 1800);
});

// ---- the murderdome's respawning barriers ----
export class MurderdomeBarricade extends SecurityBarricade {
  override type = "/obj/structure/barricade/security/murderdome";
  override deployTime = 0;
  override deployMessage = false;
  override makeDebris() {
    world.spawn("/obj/effect/murderdome/dead_barricade", this.getTurf());
  }
}
registerType("/obj/structure/barricade/security/murderdome", MurderdomeBarricade);
world.events.on("atomSpawned", (a: Atom) => {
  if (!a.isType("/obj/effect/murderdome/dead_barricade")) return;
  a.addTimer(() => {
    if (a.destroyed) return;
    world.spawn("/obj/structure/barricade/security/murderdome", a.getTurf());
    a.qdel();
  }, 1800);
});

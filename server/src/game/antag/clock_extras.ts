// The last of the clockwork cult's things: soul vessels (clock_items/soul_vessel.dm), the soothing sleeper on Reebe
// (Sleeper.dm /obj/machinery/sleeper/clockwork), and the ratvarian camera observers that let servants watch the
// station and warp down to it (camera_advanced.dm /obj/machinery/computer/camera_advanced/ratvar).
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat, type MobAction } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { dirOffset } from "@vmstation/shared";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Silicon } from "../mobs/silicon";
import { Posibrain } from "../silicon/mmi";
import { AiLaws } from "../silicon/laws";
import { Sleeper } from "../medical/medical";
import { Computer } from "../machinery/computer";
import { getOrgan, removeOrgan, type Brain } from "../medical/organs";
import { applyStatus, defineStatus, removeStatus } from "../status_effects";
import { doSparks } from "../effects/effects";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";
import { clockState, clockObjects, isServant, addServant, isReebe } from "./clockcult";

const e = escapeHtml;

// ---- soul vessels ----
/** /obj/item/mmi/posibrain/soul_vessel: an ancient positronic brain that serves only Ratvar */
export class SoulVessel extends Posibrain {
  override type = "/obj/item/mmi/posibrain/soul_vessel";
  clockworkDesc = "A soul vessel, an ancient relic that can attract the souls of the damned or simply rip a mind from an unconscious or dead human.<br><span class='brass'>If active, can serve as a positronic brain, placable in cyborg shells or clockwork construct shells.</span>";
  override braintype = "Servant";
  override beginActivationMessage = "<span class='brass'>You activate the cogwheel. It hitches and stalls as it begins spinning.</span>";
  override successMessage = "<span class='brass'>The cogwheel's rotation smooths out as the soul vessel activates.</span>";
  override failMessage = "<span class='warning'>The cogwheel creaks and grinds to a halt. Maybe you could try again?</span>";
  override newRole = "Soul Vessel";
  override welcomeMessage = "<span class='warning'>ALL PAST LIVES ARE FORGOTTEN.</span>\n<b>You are a soul vessel - a clockwork mind created by Ratvar, the Clockwork Justiciar.\nYou answer to Ratvar and his servants. It is your discretion as to whether or not to answer to anyone else.\nThe purpose of your existence is to further the goals of the servants and Ratvar himself. Above all else, serve Ratvar.</b>";
  override newMobMessage = "<span class='brass'>The soul vessel emits a jet of steam before its cogwheel smooths out.</span>";
  override deadMessage = "<span class='deadsay'>Its cogwheel, scratched and dented, lies motionless.</span>";
  override rechargeMessage = "<span class='warning'>The soul vessel's internal geis capacitor is still recharging!</span>";
  override possibleNames = ["Judge", "Guard", "Servant", "Smith", "Auger"];
  override autoping = false;
  override forceReplaceAiName = true;
  override overridesAicoreLaws = true;
  /** picked_name: the vessel's title, which becomes its brain type */
  pickedName = "";
  override initialize() {
    super.initialize();
    if (this.radio) this.radio.on = false;
    this.laws = AiLaws.create("/datum/ai_laws/ratvar");
    this.pickedName = this.brainmob?.name.replace(/-\d+$/, "") ?? pick(this.possibleNames);
    this.braintype = this.pickedName;
    clockObjects.add(this);
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const desc = this.desc;
    if (isServant(user) || user instanceof Observer) this.desc = this.clockworkDesc;
    const out = super.examine(user);
    this.desc = desc;
    return out;
  }
  override transferPersonality(candidate: Mob) {
    const ok = super.transferPersonality(candidate);
    if (ok && this.brainmob) addServant(this.brainmob, true);
    return ok;
  }
  override attackSelf(user: Mob) {
    if (!isServant(user)) return user.toChat(`<span class='warning'>You fiddle around with ${e(this.name)}, to no avail.</span>`);
    super.attackSelf(user);
  }
  /** Pressing it to a fallen heretic's head rips the mind out */
  override attack(target: Mob, user: Mob) {
    if (!isServant(user) || !(target instanceof Human)) return super.attack(target, user);
    const B = this.brainmob;
    if (!B || B.destroyed) return true;
    if (B.ckey) return user.toChat("<span class='nezbere'>\"This vessel is filled, friend. Provide it with a body.\"</span>"), true;
    if (isServant(target)) return user.toChat("<span class='nezbere'>\"It would be more wise to revive your allies, friend.\"</span>"), true;
    if (target.suiciding) return user.toChat("<span class='nezbere'>\"This ally isn't able to be revived.\"</span>"), true;
    if (target.stat === Stat.Conscious) return user.toChat(`<span class='warning'>${e(target.name)} must be dead or unconscious for you to claim their mind!</span>`), true;
    // A hat or mask that covers the skull (HIDEHAIR)
    for (const I of [target.slots.head, target.slots.wear_mask]) if (I && Number(resolvedVars(I.type).flagsInv ?? 0) & 8) return user.toChat(`<span class='warning'>${e(target.name)}'s head is covered, remove their ${e(I.name)} first!</span>`), true;
    if (target.missingLimbs?.has("head")) return user.toChat(`<span class='warning'>${e(target.name)} has no head, and thus no mind to claim!</span>`), true;
    const brain = getOrgan(target, "brain") as Brain | null;
    // Somebody already got to them, or robotics did
    if (!brain) return user.toChat(`<span class='warning'>${e(target.name)} has no brain, and thus no mind to claim!</span>`), true;
    if (brain.suicided || brain.brainmob?.suiciding) return user.toChat("<span class='nezbere'>\"This ally isn't able to be revived.\"</span>"), true;
    // Nobody's home
    if (!target.ckey) return user.toChat(`<span class='warning'>${e(target.name)} has no mind to claim!</span>`), true;
    if (B.suiciding) B.suiciding = false;
    target.playSound("sound/misc/splort.ogg", 60, true, -1);
    target.playSound("sound/magic/clockwork/anima_fragment_attack.ogg", 40, true, -1);
    // Fake death first, so they don't gasp
    if (target.stat !== Stat.Dead) {
      const msg = target.deathMessage;
      target.deathMessage = "";
      target.death();
      target.deathMessage = msg;
    }
    // Vitality matrices can still affect them
    applyStatus(target, "sigil_mark");
    this.pickedName = "Slave";
    this.braintype = this.pickedName;
    B.timeOfHostDeath = target.timeOfDeath;
    user.visibleMessage(`<span class='warning'>${e(user.name)} presses ${e(this.name)} to ${e(target.name)}'s head, ripping through the skull and carefully extracting the brain!</span>`, `<span class='brass'>You extract ${e(target.name)}'s consciousness from their body, trapping it in the soul vessel.</span>`, undefined, user);
    this.transferPersonality(target);
    B.setRealName(`${this.braintype} ${target.realName}`);
    this.name = `${this.initialName()} (${B.name})`;
    removeOrgan(target, brain, null, true);
    brain.qdel();
    target.updateIcon();
    log(LogCategory.Attack, `${user.ckey}/${user.name} trapped ${target.ckey}/${target.name} in a soul vessel`);
    return true;
  }
}
/** sigil_mark: lets a mindless body still set off sigils (until it gets back up) */
defineStatus({
  id: "sigil_mark",
  duration: -1,
  tick(s) {
    if (s.owner.stat < Stat.Dead) removeStatus(s.owner, "sigil_mark");
  },
});
// A cyborg built from a soul vessel serves Ratvar
world.events.on("cyborgBuilt", (borg: Silicon, brain: Atom) => {
  if (brain instanceof SoulVessel) addServant(borg, true);
});

// ---- the soothing sleeper: vitality heals whoever sleeps in it ----
export class ClockworkSleeper extends Sleeper {
  override type = "/obj/machinery/sleeper/clockwork";
}
let sleeperTick = 0;
world.events.on("clockProcess", () => {
  if (++sleeperTick % 4) return;
  for (const o of [...world.instancesOf(ClockworkSleeper)]) {
    if (!clockState.vitality) continue;
    const l = o.occupant;
    if (!(l instanceof Living) || l.stat === Stat.Dead) continue;
    clockState.vitality = Math.max(0, clockState.vitality - 1);
    l.adjustBruteLoss(-1);
    l.adjustFireLoss(-1);
    l.adjustOxyLoss(-5);
  }
});

// ---- the ratvarian camera observer ----
export class RatvarEye extends Mob {
  override type = "/mob/camera/aiEye/remote/ratvar";
  override density = false;
  origin: RatvarCamera | null = null;
  override initialize() {
    super.initialize();
    this.icon = "icons/mob/cameramob";
    this.iconState = "generic_camera";
    this.mouseOpacity = 0;
    this.invisibility = 0;
  }
  remoteMove(_user: Mob, dir: number) {
    const t = this.getTurf();
    if (!t) return;
    const [dx, dy] = dirOffset(dir);
    const dest = world.turfAt(t.x + dx, t.y + dy, t.z);
    if (!dest) return;
    this.glideMs = 50;
    this.setLoc(dest, true);
  }
}
export class RatvarCamera extends Computer {
  override type = "/obj/machinery/computer/camera_advanced/ratvar";
  eyeobj: RatvarEye | null = null;
  user: Living | null = null;
  warping = false;
  cancel = false;
  override initialize() {
    super.initialize();
    this.iconScreen = `ratvar${Math.ceil(Math.random() * 4)}`;
    this.iconKeyboard = `ratvar_key${Math.ceil(Math.random() * 6)}`;
    this.iconState = `ratvarcomputer${Math.ceil(Math.random() * 4)}`;
    this.updateIcon();
  }
  override isOperational() {
    return true;
  }
  override attackHand(user: Mob) {
    if (!(user instanceof Living)) return false;
    if (!isServant(user)) return user.toChat(`<span class='warning'>${e(this.name)}'s keys are in a language foreign to you, and you don't understand anything on its screen.</span>`), true;
    if (clockState.ark?.active) return user.toChat(`<span class='warning'>The Ark is active, and ${e(this.name)} has shut down.</span>`), true;
    if (this.user && this.user !== user) return user.toChat("<span class='warning'>The console is already in use!</span>"), true;
    // The eye starts over the station
    const start = world.turfAt(Math.round((world.level(world.stationZ)?.width ?? 255) / 2), Math.round((world.level(world.stationZ)?.height ?? 255) / 2), world.stationZ);
    if (!this.eyeobj || this.eyeobj.destroyed) {
      this.eyeobj = world.spawn<RatvarEye>("/mob/camera/aiEye/remote/ratvar", start);
      this.eyeobj.origin = this;
    }
    this.user = user;
    user.eye = this.eyeobj;
    const acts: MobAction[] = [
      { id: "ratvarcam_off", name: "End Camera View", icon: "icons/mob/actions/actions_silicon", state: "camera_off", use: (m) => this.removeEyeControl(m) },
      { id: "ratvarcam_warp", name: "Warp", icon: "icons/mob/actions/actions_clockcult", state: "warp_down", bg: "bg_clock", use: () => void this.warp(user) },
    ];
    for (const a of acts) user.addAction(a);
    user.toChat("<span class='brass'>You take control of the camera observer. Use the Warp action to warp to the tile you're viewing.</span>");
    return true;
  }
  removeEyeControl(user: Mob) {
    if (user.eye === this.eyeobj) user.eye = null;
    user.removeAction("ratvarcam_off");
    user.removeAction("ratvarcam_warp");
    if (this.user === user) this.user = null;
  }
  /** servant_warp: to wherever the eye is looking */
  async warp(user: Living) {
    if (this.warping) {
      this.cancel = true;
      return;
    }
    if (!clockState.servantsActive) return;
    if (!(user instanceof Human) && !(user instanceof Silicon)) return;
    const t = this.eyeobj?.getTurf();
    if (!t || !isReebe(user.z) || t.z !== world.stationZ) return;
    if (t.density || t.isType("/turf/closed")) return user.toChat("<span class='sevtug_small'>You can't teleport into a wall.</span>");
    if (t.isType("/turf/open/space")) return user.toChat(`<span class='sevtug_small'>${prob(1) ? "Servant cannot into space." : "You can't teleport into space."}</span>`);
    if (t.contents.some((c) => c.isType("/obj/effect/blessing"))) return user.toChat("<span class='sevtug_small'>This tile is blessed by holy water and deflects the warp.</span>");
    const av = resolvedVars(t.area.type);
    if (av.clockworkWarpAllowed === 0 || av.clockworkWarpAllowed === false) return user.toChat(`<span class='sevtug_small'>${e(String(av.clockworkWarpFail ?? "The structure there is too dense for warping to pierce. (This is normal in high-security areas.)"))}</span>`);
    doSparks(5, user);
    doSparks(5, t);
    const marker = world.spawn("/obj/effect/temp_visual/ratvar/warp_marker", t);
    this.warping = true;
    this.cancel = false;
    user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} flares!</span>`, `<span class='bold sevtug_small'>You begin warping to ${e(t.area.name)}...</span>`, undefined, user);
    const ok = await user.doAfter(50, user, { needHands: false, ignoreMove: true });
    this.warping = false;
    if (!marker.destroyed) marker.qdel();
    if (!ok || this.cancel) {
      this.cancel = false;
      return user.toChat("<span class='bold sevtug_small'>Warp interrupted.</span>");
    }
    t.visibleMessage(`<span class='warning'>${e(user.name)} warps in!</span>`);
    user.playSound("sound/magic/magic_missile.ogg", 50, true);
    t.playSound("sound/magic/magic_missile.ogg", 50, true);
    this.removeEyeControl(user);
    user.forceMove(t);
    user.dir = 2;
    log(LogCategory.Game, `${user.ckey}/${user.name} warped from Reebe to ${t.area.name}`);
  }
}

void registerUI;
export type { Turf };
registerType("/obj/item/mmi/posibrain/soul_vessel", SoulVessel);
registerType("/obj/machinery/sleeper/clockwork", ClockworkSleeper);
registerType("/mob/camera/aiEye/remote/ratvar", RatvarEye);
registerType("/obj/machinery/computer/camera_advanced/ratvar", RatvarCamera);

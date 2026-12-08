// The last of the clockwork cult's things: soul vessels (clock_items/soul_vessel.dm), the soothing sleeper on Reebe
// (Sleeper.dm /obj/machinery/sleeper/clockwork), and the ratvarian camera observers that let servants watch the
// station and warp down to it (camera_advanced.dm /obj/machinery/computer/camera_advanced/ratvar).
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat, type MobAction } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Silicon } from "../mobs/silicon";
import { Posibrain } from "../silicon/mmi";
import { AiLaws } from "../silicon/laws";
import { Sleeper } from "../medical/medical";
import { CameraAdvanced } from "../machinery/camera_advanced";
import { NOJAUNT_1 } from "../../engine/atom";
import { SOUTH } from "@vmstation/shared";
import { prompts } from "../input";
import { isStationLevel } from "../levels";
import { getOrgan, removeOrgan, type Brain } from "../medical/organs";
import { applyStatus, defineStatus, removeStatus } from "../status_effects";
import { doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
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
    // We want to make sure they don't deathgasp and maybe possibly explode
    target.fakedeath("soul_vessel");
    target.death();
    target.cureFakedeath("soul_vessel");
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
/** #AF0AAF as a client colour matrix */
const WARP_PURPLE = [0xaf / 255, 0, 0, 0, 0x0a / 255, 0, 0, 0, 0xaf / 255, 0, 0, 0];

/** /obj/machinery/computer/camera_advanced/ratvar: lets servants of Ratvar watch the station and warp down to it */
export class RatvarCamera extends CameraAdvanced {
  override type = "/obj/machinery/computer/camera_advanced/ratvar";
  /** servant_warp: the warp under way, and whether its button was pressed again to cancel it */
  private warping: Atom | null = null;
  private cancel = false;

  /** Initialize(): ratvar_act() */
  override initialize() {
    super.initialize();
    this.iconScreen = `ratvar${rand(1, 4)}`;
    this.iconKeyboard = `ratvar_key${rand(1, 6)}`;
    this.iconState = `ratvarcomputer${rand(1, 4)}`;
    this.updateIcon();
  }

  override process() {
    if (prob(1)) {
      this.playSound("sound/machines/clockcult/steam_whoosh.ogg", 25, true);
      world.spawn("/obj/effect/temp_visual/steam_release", this.getTurf());
    }
    return undefined;
  }

  /** CreateEye(): the eye shows, as a generic camera */
  override createEye() {
    super.createEye();
    const eye = this.eyeobj!;
    eye.visibleIcon = true;
    eye.icon = "icons/mob/cameramob";
    eye.iconState = "generic_camera";
  }

  /** can_use(): servants only, and not once the Ark is active */
  override canUse(user: Mob) {
    if (!isServant(user)) return user.toChat(`<span class='warning'>${e(this.name)}'s keys are in a language foreign to you, and you don't understand anything on its screen.</span>`), false;
    if (clockState.ark?.active) return user.toChat(`<span class='warning'>The Ark is active, and ${e(this.name)} has shut down.</span>`), false;
    return true;
  }

  protected override consoleActions(): MobAction[] {
    return [{ id: "ratvarcam_warp", name: "Warp", icon: "icons/mob/actions/actions_clockcult", state: "warp_down", bg: "bg_clock", use: (m) => void this.warp(m) }];
  }

  /** The Warp button's icon, warp_cancel while a warp is under way */
  private setWarpButton(user: Mob, state: string) {
    const button = user.actions.find((a) => a.id === "ratvarcam_warp");
    if (button) button.state = state;
    user.updateHud();
  }

  /** servant_warp: to the tile the eye is viewing, unless cancelled by pressing it again */
  async warp(user: Mob) {
    if (this.destroyed || !(user instanceof Human || user.isType("/mob/living/silicon/robot"))) return;
    if (!(user instanceof Living) || user.incapacitated()) return user.toChat("<span class='warning'>You can't do that right now!</span>");
    // No leaving unless there's servants from the get-go
    if (!clockState.servantsActive) return;
    if (this.warping) {
      this.cancel = true;
      return;
    }
    const T = this.eyeobj?.getTurf();
    if (!T || !isReebe(user.z) || !isStationLevel(T.z)) return;
    if (T.isType("/turf/closed")) return user.toChat("<span class='sevtug_small'>You can't teleport into a wall.</span>");
    if (T.isType("/turf/open/space")) return user.toChat(`<span class='sevtug_small'>${prob(1) ? "Servant cannot into space." : "You can't teleport into space."}</span>`);
    if (T.flags1 & NOJAUNT_1) return user.toChat("<span class='sevtug_small'>This tile is blessed by holy water and deflects the warp.</span>");
    const AR = T.area;
    const av = resolvedVars(AR.type);
    if (!av.clockworkWarpAllowed) return user.toChat(`<span class='sevtug_small'>${e(String(av.clockworkWarpFail ?? ""))}</span>`);
    const answer = await prompts.alert(user, `Are you sure you want to warp to ${AR.name}?`, this.name, ["Warp", "Cancel"]);
    if (answer === "Cancel" || this.destroyed || user.incapacitated()) return;
    doSparks(5, user);
    doSparks(5, T);
    const marker = world.spawn("/obj/effect/temp_visual/ratvar/warp_marker", T);
    this.warping = marker;
    user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} flares!</span>`, `<span class='bold sevtug_small'>You begin warping to ${e(AR.name)}...</span>`, undefined, user);
    this.setWarpButton(user, "warp_cancel");
    const ok = await user.doAfter(50, marker, { extraChecks: () => !this.cancel });
    if (!ok) {
      user.toChat("<span class='bold sevtug_small'>Warp interrupted.</span>");
      marker.qdel();
      this.warping = null;
      this.setWarpButton(user, "warp_down");
      this.cancel = false;
      return;
    }
    this.setWarpButton(user, "warp_down");
    T.visibleMessage(`<span class='warning'>${e(user.name)} warps in!</span>`);
    user.playSound("sound/magic/magic_missile.ogg", 50, true);
    T.playSound("sound/magic/magic_missile.ogg", 50, true);
    user.forceMove(T);
    user.dir = SOUTH;
    // flash_color(): #AF0AAF, fading back over half a second
    user.client?.sendFx({ kind: "color", colorSteps: [{ matrix: WARP_PURPLE, ms: 0 }, { matrix: null, ms: 500 }] });
    this.removeEyeControl(user);
    marker.qdel();
    this.warping = null;
    log(LogCategory.Game, `${user.ckey}/${user.name} warped from Reebe to ${AR.name}`);
  }
}

registerType("/obj/item/mmi/posibrain/soul_vessel", SoulVessel);
registerType("/obj/machinery/sleeper/clockwork", ClockworkSleeper);
registerType("/obj/machinery/computer/camera_advanced/ratvar", RatvarCamera);

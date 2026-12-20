// The CentCom pod launcher (modules/cargo/centcom_podlauncher.dm): an admin window that configures a CentCom supply
// pod and fires copies of it wherever the admin clicks, filled from one of the supplypod bays at CentCom (everything
// at once, one turf at a time in order, or a random turf), or with clones of what's there. Explosions, damage, gibbing,
// limbs, organs, stuns, stealth, silence, reversing, missiles, bursts of five, a specific target, a custom name,
// custom sounds and timings, and every pod style
import { world } from "../engine/world";
import { escapeHtml as e, type Atom } from "../engine/atom";
import { Movable } from "../engine/movable";
import { Mob, type ClickIntercept, type ClickParams } from "../engine/mob";
import type { Turf } from "../engine/turf";
import type { Area } from "../engine/area";
import type { Obj } from "../engine/obj";
import { globalProc } from "../engine/datum";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { prompts } from "../game/input";
import { registerUI } from "../game/ui";
import { addVerb } from "../game/verbs";
import { messageAdminsHtml } from "../game/announce";
import { keyName, areaCoord } from "../game/investigate";
import { deadchatBroadcast } from "../game/speech";
import { getpois } from "../game/mobs/ghost_verbs";
import { duplicateObject } from "../game/machinery/holodeck";
import { Living } from "../game/mobs/living";
import { settings } from "../config";
import { pick, rand } from "../game/util";
import { CentcomPod, PodStyle, POD_STYLES, POD_FALL_DURATION, POD_FALLING_SOUND, POD_FALLING_SOUND_LENGTH, POD_SOUND_VOLUME, launchPod } from "../game/cargo/supplypod";
import { adminTicketLog } from "./ahelp";
import { R_ADMIN } from "./rights";

/** launchChoice: how the bay is emptied into the pods */
export enum LaunchChoice {
  AllAtOnce = 0,
  Ordered = 1,
  Random = 2,
}

/** explosionChoice */
export enum ExplosionChoice {
  None = 0,
  Custom = 1,
  Maxcap = 2,
}

/** damageChoice */
export enum DamageChoice {
  None = 0,
  Custom = 1,
  Gib = 2,
}

/** The five bays, in the window's order */
const BAYS = ["/area/centcom/supplypod/loading/one", "/area/centcom/supplypod/loading/two", "/area/centcom/supplypod/loading/three", "/area/centcom/supplypod/loading/four", "/area/centcom/supplypod/loading/ert"] as const;
/** The z-level the ordered bay is read on: CentCom's */
const CENTCOM_Z = 1;
/** The centcompod's initial() delays */
const POD_LANDING_DELAY = 2000;
const POD_OPENING_DELAY = 3000;
const POD_DEPARTURE_DELAY = 3000;
/** What's never launched out of a bay */
const IGNORED_ATOMS = ["/mob/dead", "/obj/effect/landmark", "/obj/docking_port", "/atom/movable/lighting_object", "/obj/effect/particle_effect/sparks", "/obj/effect/DPtarget", "/obj/effect/supplypod_selector"];
const UI = "podlauncher";
const WINDOW = `${UI}:main`;

/** The style buttons: action, label, style */
const STYLE_BUTTONS: readonly [string, string, PodStyle][] = [
  ["styleStandard", "Standard", PodStyle.Standard],
  ["styleBluespace", "Advanced", PodStyle.Bluespace],
  ["styleSyndie", "Syndicate", PodStyle.Syndicate],
  ["styleBlue", "Deathsquad", PodStyle.Blue],
  ["styleCult", "Cult Pod", PodStyle.Cult],
  ["styleMissile", "Missile", PodStyle.Missile],
  ["styleSMissile", "Syndicate Missile", PodStyle.RedMissile],
  ["styleBox", "Supply Crate", PodStyle.Box],
  ["styleHONK", "HONK", PodStyle.Honk],
  ["styleFruit", "Fruit~", PodStyle.Fruit],
  ["styleInvisible", "Invisible", PodStyle.Invisible],
  ["styleGondola", "Gondola (alive)", PodStyle.Gondola],
  ["styleSeeThrough", "Show Contents (See-Through Pod)!", PodStyle.Seethrough],
];

/** typecache_filter_list_reverse(list, ignored_atoms) */
const launchable = (atoms: readonly Atom[]): Movable[] => atoms.filter((A): A is Movable => A instanceof Movable && !IGNORED_ATOMS.some((t) => A.isType(t)));

/** sleep() */
const sleep = (ms: number) => new Promise<void>((resolve) => globalProc.addTimer(resolve, ms));

/** Every open launcher, by its admin */
const launchers = new Map<Player, CentcomPodLauncher>();

export class CentcomPodLauncher implements ClickIntercept {
  /** Where the admin was before teleporting to CentCom */
  oldTurf: Turf | null = null;
  bay: Area | null;
  /** Launch duplicates of the bay's atoms rather than the atoms themselves */
  launchClone = false;
  launchChoice = LaunchChoice.Ordered;
  explosionChoice = ExplosionChoice.None;
  damageChoice = DamageChoice.None;
  /** Launch mode: every click launches a pod */
  launcherActivated = false;
  /** Five pods at once in a 3x3 area around the target */
  effectBurst = false;
  effectAnnounce = true;
  /** How many turfs in the bay have something to launch */
  numTurfs = 0;
  /** The ordered launch's index (from 1) into acceptableTurfs */
  launchCounter = 1;
  /** Launch at this atom rather than where the admin clicks */
  specificTarget: Atom | null = null;
  /** The bay's turfs, read top left to bottom right */
  orderedArea: (Turf | null)[] = [];
  /** The turfs in orderedArea with something on them to launch */
  acceptableTurfs: Turf[] = [];
  /** What goes in the next pod */
  launchList: Movable[] = [];
  /** Marks the next turf an ordered launch takes from */
  readonly selector: Obj;
  /** The pod the window configures; every launch is a copy of it */
  readonly tempPod: CentcomPod;
  private destroyed = false;

  constructor(readonly holder: Player) {
    this.bay = world.areas.get(BAYS[0]) ?? null;
    this.selector = world.spawn<Obj>("/obj/effect/supplypod_selector", null);
    // Made in the pod storage room's area, which isn't any turf of it
    this.tempPod = world.spawn<CentcomPod>("/obj/structure/closet/supplypod/centcompod", null);
    this.orderedArea = this.createOrderedArea(this.bay);
  }

  /** The bay's number for the window: 1 to 4, 5 for the ERT bay */
  private bayNumber(): number {
    return this.bay ? BAYS.findIndex((t) => this.bay!.isType(t)) + 1 : 0;
  }

  html(): string {
    const pod = this.tempPod;
    const button = (label: string, act: string, selected: boolean, tooltip = "", disabled = false) => {
      if (disabled) return `<span class='linkOff' title='${e(tooltip)}'>${e(label)}</span>`;
      return `<a href='#'${selected ? " class='linkOn'" : ""} data-act='${act}' data-p='{}' title='${e(tooltip)}'>${e(label)}</a>`;
    };
    const section = (label: string, buttons: string[]) => `<div><b>${e(label)}</b> ${buttons.join(" ")}</div>`;
    const bay = this.bay?.name ?? "";
    const oldArea = this.oldTurf?.area?.name ?? null;
    const B = this.bayNumber();
    let html = "<div class='notice'>To use this, simply spawn the atoms you want in one of the five Centcom Supplypod Bays. Items in the bay will then be launched inside your supplypod, one turf-full at a time! You can optionally use the following buttons to configure how the supplypod acts.</div>";
    html += "<div class='statusDisplay'><h3>Centcom Pod Customization (to be used against helen weinstein)</h3>";
    html += section("Which supplypod bay will you use?", [
      button("Bay #1", "bay1", B === 1),
      button("Bay #2", "bay2", B === 2),
      button("Bay #3", "bay3", B === 3),
      button("Bay #4", "bay4", B === 4),
      button("ERT Bay", "bay5", B === 5, "This bay is located on the western edge of CentCom. Its the glass room directly west of where ERT spawn, and south of the CentCom ferry. Useful for launching ERT/Deathsquads/etc. onto the station via drop pods."),
    ]);
    html += section("Teleport to:", [button(bay, "teleportCentcom", false), button(oldArea ?? "where you were", "teleportBack", false, "", !oldArea)]);
    html += section("Launch the real atoms?", [button("Launch Clones", "launchClone", this.launchClone, "Choosing this will create a duplicate of the item to be launched in Centcom, allowing you to send one type of item multiple times. Either way, the atoms are forceMoved into the supplypod after it lands (but before it opens).")]);
    html += section("Launch all at once?", [
      button("Ordered", "launchOrdered", this.launchChoice === LaunchChoice.Ordered, 'Instead of launching everything in the bay at once, this will "scan" things (one turf-full at a time) in order, left to right and top to bottom. Refreshing will reset the "scanner" to the top-leftmost position.'),
      button("Random", "launchRandom", this.launchChoice === LaunchChoice.Random, "Instead of launching everything in the bay at once, this will launch one random turf of items at a time."),
    ]);
    html += section("Add an explosion?", [
      button("Custom Size", "explosionCustom", this.explosionChoice === ExplosionChoice.Custom, "This will cause an explosion of whatever size you like (including flame range) to occur as soon as the supplypod lands. Dont worry, supply-pods are explosion-proof!"),
      button("Adminbus", "explosionBus", this.explosionChoice === ExplosionChoice.Maxcap, "This will cause a maxcap explosion (dependent on server config) to occur as soon as the supplypod lands. Dont worry, supply-pods are explosion-proof!"),
    ]);
    html += section("Extra damage?", [
      button("Custom Damage", "damageCustom", this.damageChoice === DamageChoice.Custom, "Anyone caught under the pod when it lands will be dealt this amount of brute damage. Sucks to be them!"),
      button("Gib", "damageGib", this.damageChoice === DamageChoice.Gib, "This will attempt to gib any mob caught under the pod when it lands, as well as dealing a nice 5000 brute damage. Ya know, just to be sure!"),
    ]);
    html += section("Damaging effects?", [
      button("Stun", "effectStun", pod.effectStun, "Anyone who is on the turf when the supplypod is launched will be stunned until the supplypod lands. They cant get away that easy!"),
      button("Delimb", "effectLimb", pod.effectLimb, "This will cause anyone caught under the pod to lose a limb, excluding their head."),
      button("Yeet Organs", "effectOrgans", pod.effectOrgans, "This will cause anyone caught under the pod to lose all their limbs and organs in a spectacular fashion."),
    ]);
    html += section("Movement effects?", [
      button("Bluespace", "effectBluespace", pod.bluespace, "Gives the supplypod an advanced Bluespace Recyling Device. After opening, the supplypod will be warped directly to the surface of a nearby NT-designated trash planet (/r/ss13)."),
      button("Stealth", "effectStealth", pod.effectStealth, 'This hides the red target icon from appearing when you launch the supplypod. Combos well with the "Invisible" style. Sneak attack, go!'),
      button("Quiet Landing", "effectQuiet", pod.effectQuiet, "This will keep the supplypod from making any sounds, except for those specifically set by admins in the Sound section."),
      button("Reverse Mode", "effectReverse", pod.reversing, "This pod will not send any items. Instead, after landing, the supplypod will close (similar to a normal closet closing), and then launch back to the right centcom bay to drop off any new contents."),
      button("Missile Mode", "effectMissile", pod.effectMissile, "This pod will not send any items. Instead, it will immediatley delete after landing (Similar visually to setting openDelay & departDelay to 0, but this looks nicer). Useful if you just wanna fuck some shit up. Combos well with the Missile style."),
      button("Any Descent Angle", "effectCircle", pod.effectCircle, "This will make the supplypod come in from any angle. Im not sure why this feature exists, but here it is."),
      button("Machine Gun Mode", "effectBurst", this.effectBurst, "This will make each click launch 5 supplypods inaccuratly around the target turf (a 3x3 area). Combos well with the Missle Mode if you dont want shit lying everywhere after."),
      button("Specific Target", "effectTarget", !!this.specificTarget, "This will make the supplypod target a specific atom, instead of the mouses position. Smiting does this automatically!"),
    ]);
    html += section("Change Name/Desc?", [
      button("Custom Name/Desc", "effectName", pod.adminNamed, "Allows you to add a custom name and description."),
      button("Alert Ghosts", "effectAnnounce", this.effectAnnounce, "Alerts ghosts when a pod is launched. Useful if some dumb shit is aboutta come outta the pod."),
    ]);
    html += section("Sound?", [
      button("Custom Falling Sound", "fallingSound", pod.fallingSound !== POD_FALLING_SOUND, "Choose a sound to play as the pod falls. Note that for this to work right you should know the exact length of the sound, in seconds."),
      button("Custom Landing Sound", "landingSound", !!pod.landingSound, "Choose a sound to play when the pod lands."),
      button("Custom Opening Sound", "openingSound", !!pod.openingSound, "Choose a sound to play when the pod opens."),
      button("Custom Leaving Sound", "leavingSound", !!pod.leavingSound, "Choose a sound to play when the pod departs (whether that be delection in the case of a bluespace pod, or leaving for centcom for a reversing pod)."),
      button("Admin Sound Volume", "soundVolume", pod.soundVolume !== POD_SOUND_VOLUME, "Choose the volume for the sound to play at. Default values are between 1 and 100, but hey, do whatever. Im a tooltip, not a cop."),
    ]);
    html += section("Delay timers?", [
      button("Custom Falling Duration", "fallDuration", pod.fallDuration !== 400, "Set how long the animation for the pod falling lasts. Create dramatic, slow falling pods!"),
      button("Custom Landing Time", "landingDelay", pod.landingDelay !== 2000, "Choose the amount of time it takes for the supplypod to hit the station. By default this value is 0.5 seconds."),
      button("Custom Opening Time", "openingDelay", pod.openingDelay !== 3000, "Choose the amount of time it takes for the supplypod to open after landing. Useful for giving whatevers inside the pod a nice dramatic entrance! By default this value is 3 seconds."),
      button("Custom Leaving Time", "departureDelay", pod.departureDelay !== 3000, "Choose the amount of time it takes for the supplypod to leave after landing. By default this value is 3 seconds."),
    ]);
    html += section(
      "Style?",
      STYLE_BUTTONS.map(([act, label, style]) => button(label, act, pod.style === style)),
    );
    html += "</div><div class='statusDisplay'>";
    html += section(`${this.numTurfs} turfs in ${bay}`, [
      button("Refresh Pod Bay", "refresh", false, "Manually refreshes the possible things to launch in the pod bay."),
      button("Enter Launch Mode", "giveLauncher", this.launcherActivated, "THE CODEX ASTARTES CALLS THIS MANEUVER: STEEL RAIN"),
      button("Clear Selected Bay", "clearBay", false, "This will delete all objs and mobs from the selected bay."),
    ]);
    html += "</div>";
    return html;
  }

  open(): void {
    this.holder.openWindow({ id: WINDOW, kind: "browse", title: "Config/Launch Supplypod", width: 700, height: 700, data: { html: this.html() } });
  }

  refreshWindow(): void {
    if (!this.destroyed) this.holder.updateWindow(WINDOW, { html: this.html() });
  }

  /** ui_act() */
  async act(action: string): Promise<boolean> {
    const user = this.holder.mob;
    const pod = this.tempPod;
    switch (action) {
      // ---- utilities ----
      case "bay1":
      case "bay2":
      case "bay3":
      case "bay4":
      case "bay5":
        this.bay = world.areas.get(BAYS[Number(action.slice(3)) - 1]) ?? null;
        this.refreshBay();
        return true;
      case "teleportCentcom": {
        const M = this.holder.mob;
        if (!M) return false;
        this.oldTurf = M.getTurf();
        const A = this.bay;
        const turfs = A ? [...A.turfs] : [];
        const T = turfs.length ? pick(turfs) : null;
        if (!T) {
          M.toChat("Nowhere to jump to!");
          return false;
        }
        M.forceMove(T);
        // AREACOORD(A): the area's own coordinates are its first turf's
        log(LogCategory.Admin, `${keyName(M)} jumped to ${areaCoord(turfs[0])}`);
        messageAdminsHtml(`${e(keyName(M))} jumped to ${e(areaCoord(turfs[0]))}`);
        return true;
      }
      case "teleportBack": {
        const M = this.holder.mob;
        if (!M) return false;
        if (!this.oldTurf) {
          M.toChat("Nowhere to jump to!");
          return false;
        }
        M.forceMove(this.oldTurf);
        log(LogCategory.Admin, `${keyName(M)} jumped to ${areaCoord(this.oldTurf)}`);
        messageAdminsHtml(`${e(keyName(M))} jumped to ${e(areaCoord(this.oldTurf))}`);
        return true;
      }

      // ---- launch style ----
      case "launchClone":
        this.launchClone = !this.launchClone;
        return true;
      case "launchOrdered":
      case "launchRandom": {
        const choice = action === "launchOrdered" ? LaunchChoice.Ordered : LaunchChoice.Random;
        // Pressing the current choice goes back to launching everything at once
        if (this.launchChoice === choice) {
          this.launchChoice = LaunchChoice.AllAtOnce;
          this.updateSelector();
          return false;
        }
        this.launchChoice = choice;
        this.updateSelector();
        return true;
      }

      // ---- pod effects ----
      case "explosionCustom": {
        if (this.explosionChoice === ExplosionChoice.Custom) {
          this.explosionChoice = ExplosionChoice.None;
          pod.explosionSize = [0, 0, 0, 0];
          return false;
        }
        const boomInput: number[] = [];
        for (const name of ["Devastation", "Heavy Damage", "Light Damage", "Flame"]) {
          const n = user ? await prompts.num(user, `Enter the ${name} range of the explosion. WARNING: This ignores the bomb cap!`, `${name} Range`, 0) : null;
          if (n === null) return false;
          boomInput.push(n);
        }
        this.explosionChoice = ExplosionChoice.Custom;
        pod.explosionSize = boomInput;
        return true;
      }
      case "explosionBus": {
        if (this.explosionChoice === ExplosionChoice.Maxcap) {
          this.explosionChoice = ExplosionChoice.None;
          pod.explosionSize = [0, 0, 0, 0];
          return false;
        }
        this.explosionChoice = ExplosionChoice.Maxcap;
        // The server's max cap; the flame range follows the light range
        const cap = settings.game.bombCap;
        pod.explosionSize = [cap.devastation, cap.heavy, cap.light, cap.light];
        return true;
      }
      case "damageCustom": {
        if (this.damageChoice === DamageChoice.Custom) {
          this.damageChoice = DamageChoice.None;
          pod.damage = 0;
          return false;
        }
        const damageInput = user ? await prompts.num(user, "Enter the amount of brute damage dealt by getting hit", "How much damage to deal", 0) : null;
        if (damageInput === null) return false;
        this.damageChoice = DamageChoice.Custom;
        pod.damage = damageInput;
        return true;
      }
      case "damageGib":
        if (this.damageChoice === DamageChoice.Gib) {
          this.damageChoice = DamageChoice.None;
          pod.damage = 0;
          pod.effectGib = false;
          return false;
        }
        this.damageChoice = DamageChoice.Gib;
        pod.damage = 5000;
        pod.effectGib = true;
        return true;
      case "effectName": {
        // Already named: the style's name and description come back
        if (pod.adminNamed) {
          pod.adminNamed = false;
          pod.setStyle(pod.style);
          return false;
        }
        const [, defaultName, defaultDesc] = POD_STYLES[pod.style - 1];
        const nameInput = user ? await prompts.text(user, "Enter a custom name", "Custom name", 1024, defaultName) : null;
        if (nameInput === null) return false;
        const descInput = user ? await prompts.text(user, "Enter a custom desc", "Custom description", 1024, defaultDesc) : null;
        if (descInput === null) return false;
        pod.name = nameInput;
        pod.desc = descInput;
        pod.adminNamed = true;
        return true;
      }
      case "effectStun":
        pod.effectStun = !pod.effectStun;
        return true;
      case "effectLimb":
        pod.effectLimb = !pod.effectLimb;
        return true;
      case "effectOrgans":
        pod.effectOrgans = !pod.effectOrgans;
        return true;
      case "effectBluespace":
        pod.bluespace = !pod.bluespace;
        return true;
      case "effectStealth":
        pod.effectStealth = !pod.effectStealth;
        return true;
      case "effectQuiet":
        pod.effectQuiet = !pod.effectQuiet;
        return true;
      case "effectMissile":
        pod.effectMissile = !pod.effectMissile;
        return true;
      case "effectCircle":
        pod.effectCircle = !pod.effectCircle;
        return true;
      case "effectBurst":
        this.effectBurst = !this.effectBurst;
        return true;
      case "effectAnnounce":
        this.effectAnnounce = !this.effectAnnounce;
        return true;
      case "effectReverse":
        pod.reversing = !pod.reversing;
        return true;
      case "effectTarget": {
        if (this.specificTarget) {
          this.specificTarget = null;
          return false;
        }
        if (!user) return false;
        const mobs = getpois();
        const inputTarget = await prompts.choose(user, "Target: Select a mob! (Smiting does this automatically)", mobs.map((m) => m.name));
        if (inputTarget === null) return false;
        const id = mobs.find((m) => m.name === inputTarget)?.id;
        this.specificTarget = id === undefined ? null : (world.get(id) ?? null);
        return true;
      }

      // ---- timers ----
      case "fallDuration":
      case "landingDelay":
      case "openingDelay":
      case "departureDelay": {
        const initial = { fallDuration: POD_FALL_DURATION, landingDelay: POD_LANDING_DELAY, openingDelay: POD_OPENING_DELAY, departureDelay: POD_DEPARTURE_DELAY }[action];
        // Already changed: back to the default
        if (pod[action] !== initial) {
          pod[action] = initial;
          return false;
        }
        const prompt = {
          fallDuration: "Enter the duration of the pod's falling animation, in seconds",
          landingDelay: "Enter the time it takes for the pod to land, in seconds",
          openingDelay: "Enter the time it takes for the pod to open after landing, in seconds",
          departureDelay: "Enter the time it takes for the pod to leave after opening, in seconds",
        }[action];
        const timeInput = user ? await prompts.num(user, "Delay Time", prompt, initial / 1000) : null;
        if (timeInput === null) return false;
        pod[action] = 1000 * timeInput;
        return true;
      }

      // ---- admin sounds ----
      case "fallingSound": {
        if (pod.fallingSound !== POD_FALLING_SOUND) {
          pod.fallingSound = POD_FALLING_SOUND;
          pod.fallingSoundLength = POD_FALLING_SOUND_LENGTH;
          return false;
        }
        const soundInput = user ? await this.pickSound(user, "Please pick a sound file to play when the pod lands! NOTICE: Take a note of exactly how long the sound is.") : null;
        if (soundInput === null) return false;
        const timeInput = user ? await prompts.num(user, "Pick a Sound File", "What is the exact length of the sound file, in seconds. This number will be used to line the sound up so that it finishes right as the pod lands!", 0.3) : null;
        if (timeInput === null) return false;
        pod.fallingSound = soundInput;
        pod.fallingSoundLength = 10 * timeInput;
        return true;
      }
      case "landingSound":
      case "openingSound":
      case "leavingSound": {
        if (pod[action] !== null) {
          pod[action] = null;
          return false;
        }
        const prompt = {
          landingSound: 'Please pick a sound file to play when the pod lands! I reccomend a nice "oh shit, i\'m sorry", incase you hit someone with the pod.',
          openingSound: "Please pick a sound file to play when the pod opens! I reccomend a stock sound effect of kids cheering at a party, incase your pod is full of fun exciting stuff!",
          leavingSound: "Please pick a sound file to play when the pod leaves! I reccomend a nice slide whistle sound, especially if you're using the reverse pod effect.",
        }[action];
        const soundInput = user ? await this.pickSound(user, prompt) : null;
        if (soundInput === null) return false;
        pod[action] = soundInput;
        return true;
      }
      case "soundVolume": {
        if (pod.soundVolume !== POD_SOUND_VOLUME) {
          pod.soundVolume = POD_SOUND_VOLUME;
          return false;
        }
        const soundInput = user ? await prompts.num(user, "Pick Admin Sound Volume", "Please pick a volume. Default is between 1 and 100 with 50 being average, but pick whatever. I'm a notification, not a cop. If you still cant hear your sound, consider turning on the Quiet effect. It will silence all pod sounds except for the custom admin ones set by the previous three buttons.") : null;
        if (soundInput === null) return false;
        pod.soundVolume = soundInput;
        return true;
      }

      // ---- style ----
      case "refresh":
        this.refreshBay();
        return true;
      case "giveLauncher":
        this.launcherActivated = !this.launcherActivated;
        this.updateCursor(this.launcherActivated);
        return true;
      case "clearBay":
        if (user && (await prompts.alert(user, `This will delete all objs and mobs in ${this.bay?.name ?? ""}. Are you sure?`, "Confirmation", ["Delete that shit", "No"])) === "Delete that shit") {
          this.clearBay();
          this.refreshBay();
        }
        return true;
    }
    const style = STYLE_BUTTONS.find(([act]) => act === action);
    if (!style) return false;
    pod.setStyle(style[2]);
    return true;
  }

  /** input() as sound: one of the game's sound files, by its path */
  private async pickSound(user: Mob, prompt: string): Promise<string | null> {
    const path = await prompts.text(user, "Pick a Sound File", prompt, 256);
    return path ? path.trim() : null;
  }

  /** updateCursor(): in launch mode, the admin's clicks come here */
  updateCursor(launching: boolean): void {
    this.holder.setMouseOverride(launching ? ["icons/effects/supplypod_target", "icons/effects/supplypod_down_target"] : null);
    if (launching) this.holder.clickIntercept = this;
    else if (this.holder.clickIntercept === this) this.holder.clickIntercept = null;
  }

  /** InterceptClickOn(): a left click launches a pod there (or at the specific target) */
  interceptClickOn(_user: Mob, params: ClickParams, target: Atom): boolean {
    if (!this.launcherActivated) return false;
    // Clicking on UI elements shouldn't launch a pod
    if (target.isType("/obj/screen")) return false;
    if (params.button === "left") void this.leftClick(target);
    return true;
  }

  private async leftClick(clicked: Atom | null): Promise<void> {
    this.preLaunch();
    let target: Turf | null;
    if (this.specificTarget) target = this.specificTarget.getTurf();
    else if (clicked) target = clicked.getTurf();
    else return;
    if (this.effectAnnounce) deadchatBroadcast("A special package is being launched at the station!", "", { turf: target?.getTurf() });
    const bouttaDie = target ? target.contents.filter((M): M is Living => M instanceof Living) : [];
    this.supplypodPunishLog(bouttaDie);
    if (!this.effectBurst) {
      this.launch(target);
      return;
    }
    for (let i = 0; i < 5; i++) {
      // The target was deleted during the show
      if (!target || target.destroyed) break;
      this.preLaunch();
      // Randomly adjacent to (or the same as) the target, unless that's off the map
      const LZ = world.turfAt(target.x + rand(-1, 1), target.y + rand(-1, 1), target.z);
      this.launch(LZ ?? target);
      // Looks cooler than them all appearing at once
      await sleep(Math.random() * 2);
    }
  }

  /** refreshBay(): recount the bay, whenever it's switched or refreshed */
  refreshBay(): void {
    this.orderedArea = this.createOrderedArea(this.bay);
    this.preLaunch();
  }

  /** createOrderedArea(): the bay's turfs, top left to bottom right, assuming it's a rectangle */
  createOrderedArea(A: Area | null): (Turf | null)[] {
    if (!A) {
      this.holder.mob?.toChat("No /area/centcom/supplypod/loading/one (or /two or /three or /four) in the world! You can make one yourself (then refresh) for now, but yell at a mapper to fix this, today!");
      return this.orderedArea;
    }
    const orderedArea: (Turf | null)[] = [];
    // An area's turfs in world order: by z, then y, then x
    const turfs = [...A.turfs].sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x);
    if (turfs.length) {
      let startX = turfs[0].x;
      let endX = turfs[0].x;
      let startY = turfs[0].y;
      let endY = turfs[0].y;
      for (const T of turfs) {
        if (T.x < startX) startX = T.x;
        else if (T.x > endX) endX = T.x;
        else if (T.y > startY) startY = T.y;
        else if (T.y < endY) endY = T.y;
      }
      for (let i = endY; i <= startY; i++) for (let j = startX; j <= endX; j++) orderedArea.push(world.turfAt(j, startY - (i - endY), CENTCOM_Z));
    }
    return orderedArea;
  }

  /** preLaunch(): the turfs with something to launch, and what goes in the next pod */
  preLaunch(): void {
    this.numTurfs = 0;
    this.acceptableTurfs = [];
    for (const T of this.orderedArea) {
      if (!T || !launchable(T.contents).length) continue;
      this.acceptableTurfs.push(T);
      this.numTurfs++;
    }
    this.launchList = [];
    // Nothing goes in a reversing pod or a missile
    if (this.acceptableTurfs.length && !this.tempPod.reversing && !this.tempPod.effectMissile) {
      const add = (atoms: Movable[]) => {
        for (const O of atoms) if (!this.launchList.includes(O)) this.launchList.push(O);
      };
      switch (this.launchChoice) {
        case LaunchChoice.AllAtOnce:
          for (const T of this.acceptableTurfs) add(launchable(T.contents));
          break;
        case LaunchChoice.Ordered:
          // launchCounter is moved on by launch()
          if (this.launchCounter > this.acceptableTurfs.length) this.launchCounter = 1;
          add(launchable(this.acceptableTurfs[this.launchCounter - 1].contents));
          break;
        case LaunchChoice.Random: {
          const T = this.acceptableTurfs.splice(Math.floor(Math.random() * this.acceptableTurfs.length), 1)[0];
          add(launchable(T.contents));
          break;
        }
      }
    }
    this.updateSelector();
  }

  /** launch(): a copy of the configured pod, filled from the launch list (or with clones of it), fired at a turf */
  launch(A: Turf | null): void {
    if (!A) return;
    const toLaunch = duplicateObject(this.tempPod, null, false, false) as CentcomPod;
    // Not a simple value, so DuplicateObject() doesn't copy it
    toLaunch.bay = this.bay;
    // So the door doesn't flicker on right after it lands
    toLaunch.updateIcon();
    // The shipping lane area, which isn't any turf of it
    toLaunch.forceMove(null);
    if (this.launchClone) {
      for (const O of this.launchList) (duplicateObject(O, null, false, false) as Movable).forceMove(toLaunch);
      launchPod(A, toLaunch);
      // Taking the atoms themselves moves through the bay by itself
      this.launchCounter++;
      return;
    }
    for (const O of this.launchList) O.forceMove(toLaunch);
    launchPod(A, toLaunch);
  }

  /** updateSelector(): mark the turf after the next one an ordered launch takes from */
  updateSelector(): void {
    if (this.launchChoice === LaunchChoice.Ordered && this.acceptableTurfs.length && !this.tempPod.reversing && !this.tempPod.effectMissile) {
      let index = this.launchCounter + 1;
      if (index > this.acceptableTurfs.length) index = 1;
      this.selector.forceMove(this.acceptableTurfs[index - 1]);
    } else this.selector.forceMove(null);
  }

  /** clearBay(): delete every obj and mob in the bay */
  clearBay(): void {
    if (!this.bay) return;
    const contents = (A: Area) => A.turfs.flatMap((T) => T.getAllContents().slice(1));
    for (const O of contents(this.bay)) if (O.isType("/obj")) O.qdel();
    for (const M of contents(this.bay)) if (M instanceof Mob) M.qdel();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.updateCursor(false);
    this.tempPod.qdel();
    this.selector.qdel();
    if (launchers.get(this.holder) === this) launchers.delete(this.holder);
  }

  /** supplypod_punish_log() */
  private supplypodPunishLog(whoDyin: Living[]): void {
    const pod = this.tempPod;
    const podString = this.effectBurst ? "5 pods" : "a pod";
    let whomString = "";
    for (const M of whoDyin) whomString += `${keyName(M)}, `;
    const delayString = pod.landingDelay === POD_LANDING_DELAY ? "" : ` Delay=${pod.landingDelay / 1000}s`;
    const damageString = pod.damage === 0 ? "" : ` Dmg=${pod.damage}`;
    let explosionString = "";
    const B = pod.explosionSize;
    if (B[0] + B[1] + B[2] + B[3] !== 0) {
      explosionString = " Boom=|";
      for (const X of B) explosionString += `${X}|`;
    }
    const msg = `launched ${podString}${whomString}.${delayString}${damageString}${explosionString}`;
    const usr = this.holder.mob ? keyName(this.holder.mob) : this.holder.userkey;
    messageAdminsHtml(`${e(usr)} ${e(msg)} in ${e(areaCoord(this.specificTarget))}.`);
    for (const M of whoDyin) if (M.userkey) adminTicketLog(M.userkey, `${usr} ${msg}`);
  }
}

/** centcom_podlauncher(): open a launcher for this admin */
export function openPodLauncher(p: Player): CentcomPodLauncher {
  launchers.get(p)?.destroy();
  const plaunch = new CentcomPodLauncher(p);
  launchers.set(p, plaunch);
  plaunch.open();
  return plaunch;
}

registerUI(UI, async (p, action) => {
  const plaunch = launchers.get(p);
  if (!plaunch) return;
  // GLOB.admin_state
  if (!p.checkRights(R_ADMIN)) {
    p.closeWindow(WINDOW);
    plaunch.destroy();
    return;
  }
  await plaunch.act(action);
  plaunch.refreshWindow();
});

/** ui_close(): closing the window deletes the launcher */
world.events.on("uiClosed", (p: Player, id: string) => {
  if (id === WINDOW) launchers.get(p)?.destroy();
});

addVerb({ name: "centcom_podlauncher", label: "Config/Launch Supplypod", category: "Admin", rights: R_ADMIN, run: (p) => void openPodLauncher(p) });

// Supply drop pods (modules/cargo/supplypod.dm). Whatever launches a pod makes a landing marker (DPtarget), which
// plays the falling sound, drops the pod in at an angle, and puts the real pod down; the pod lands (hurting, gibbing
// or exploding as configured), opens after a delay, and then leaves: bluespace pods vanish in a shower of sparks,
// reversing pods close over whatever is on their turf and fly back up. A gondola-styled pod becomes a living gondola
// that carries the delivery in its belly, and a see-through pod looks like its own contents falling.
import { ALL_DIRS, type Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Area } from "../../engine/area";
import { globalProc } from "../../engine/datum";
import { registerType } from "../../engine/registry";
import { Closet } from "../objects/structures";
import { Effect, doSparks } from "../effects/effects";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { explosion } from "../explosion";
import { isBlacklistedCargoType } from "./cargo";
import type { SupplyOrder } from "./order";
import { pick, rand, getEdgeTargetTurf } from "../util";

/** STYLE_*: what a pod looks like, an index into POD_STYLES */
export enum PodStyle {
  Standard = 1,
  Bluespace,
  Centcom,
  Syndicate,
  Blue,
  Cult,
  Missile,
  RedMissile,
  Box,
  Honk,
  Fruit,
  Invisible,
  Gondola,
  Seethrough,
}

/** POD_STYLES: [icon state, name, desc] for each style */
export const POD_STYLES: readonly (readonly [string, string, string])[] = [
  ["supplypod", "supply pod", "A Nanotrasen supply drop pod."],
  ["bluespacepod", "bluespace supply pod", "A Nanotrasen Bluespace supply pod. Teleports back to CentCom after delivery."],
  ["centcompod", "Centcom supply pod", "A Nanotrasen supply pod, this one has been marked with Central Command's designations. Teleports back to Centcom after delivery."],
  ["syndiepod", "blood-red supply pod", "A dark, intimidating supply pod, covered in the blood-red markings of the Syndicate. It's probably best to stand back from this."],
  ["squadpod", "MK. II supply pod", "A Nanotrasen supply pod. This one has been marked the markings of some sort of elite strike team."],
  ["cultpod", "bloody supply pod", "A Nanotrasen supply pod covered in scratch-marks, blood, and strange runes."],
  ["missilepod", "cruise missile", "A big ass missile that didn't seem to fully detonate. It was likely launched from some far-off deep space missile silo. There appears to be an auxillery payload hatch on the side, though manually opening it is likely impossible."],
  ["smissilepod", "Syndicate cruise missile", "A big ass, blood-red missile that didn't seem to fully detonate. It was likely launched from some deep space Syndicate missile silo. There appears to be an auxillery payload hatch on the side, though manually opening it is likely impossible."],
  ["boxpod", "Aussec supply crate", "An incredibly sturdy supply crate, designed to withstand orbital re-entry. Has 'Aussec Armory - 2532' engraved on the side."],
  ["honkpod", "HONK pod", "A brightly-colored supply pod. It likely originated from the Clown Federation."],
  ["fruitpod", "Orange", "An angry orange."],
  ["", "S.T.E.A.L.T.H. pod MKVII", "A supply pod that, under normal circumstances, is completely invisible to conventional methods of detection. How are you even seeing this?"],
  ["gondolapod", "gondola", "The silent walker. This one seems to be part of a delivery agency."],
  ["", "", ""],
];

/** The pods' initial() values, which the landing marker and the pod launcher compare against */
export const POD_FALL_DURATION = 4;
export const POD_FALLING_SOUND = "sound/weapons/mortar_long_whistle.ogg";
export const POD_FALLING_SOUND_LENGTH = 11;
export const POD_SOUND_VOLUME = 80;
/** The falling sound used when the landing is quicker than the long one */
const SHORT_FALLING_SOUND = "sound/weapons/mortar_whistle.ogg";
const SHORT_FALLING_SOUND_LENGTH = 3;

/** bodypart body_part flags: the pod only pops off limbs that are neither of these */
const HEAD = 1 << 0;
const CHEST = 1 << 1;

/** sleep(): the rest of the proc waits this many deciseconds */
const sleep = (ds: number) => new Promise<void>((resolve) => globalProc.addTimer(resolve, ds));

/** Something that can hold a pod's delivery: the pod itself or its gondola (setOpened()/setClosed()) */
interface PodHolder {
  setOpened?(): void;
  setClosed?(): void;
}

/** Get_Pixel_Angle(): the angle of a pixel offset, clockwise from north */
function getPixelAngle(y: number, x: number): number {
  if (!y) return x >= 0 ? 90 : 270;
  let angle = (Math.atan(x / y) * 180) / Math.PI;
  if (y < 0) angle += 180;
  else if (x < 0) angle += 360;
  return angle;
}

export class SupplyPod extends Closet {
  override type = "/obj/structure/closet/supplypod";
  override anchored = true;
  override canWeldShut = false;
  /** Named by an admin with the pod launcher: setStyle() leaves the name alone */
  adminNamed = false;
  /** Deletes itself (in a shower of sparks) after landing */
  bluespace = false;
  landingDelay = 30;
  openingDelay = 30;
  /** How long after opening it leaves: deleting if bluespace, flying back up if reversing */
  departureDelay = 30;
  /** Brute damage to every mob under it when it lands */
  damage = 0;
  /** Everyone on the landing turf is stunned until it lands */
  effectStun = false;
  /** Pops a limb off everyone caught under it */
  effectLimb = false;
  /** Throws out every organ and limb of everyone caught under it */
  effectOrgans = false;
  effectGib = false;
  /** No landing marker shown */
  effectStealth = false;
  /** No sounds, explosions included (but the admin sounds still play) */
  effectQuiet = false;
  /** Deletes the moment it lands */
  effectMissile = false;
  /** Comes in from any angle */
  effectCircle = false;
  style: PodStyle = PodStyle.Standard;
  /** Sends nothing: after opening, it closes over whatever is under it and flies back to CentCom */
  reversing = false;
  fallDuration = POD_FALL_DURATION;
  fallingSoundLength = POD_FALLING_SOUND_LENGTH;
  fallingSound = POD_FALLING_SOUND;
  landingSound: string | null = null;
  openingSound: string | null = null;
  leavingSound: string | null = null;
  soundVolume = POD_SOUND_VOLUME;
  /** The CentCom bay a launched pod came from, which a reversing pod returns to */
  bay: Area | null = null;
  explosionSize: number[] = [0, 0, 2, 3];
  /** Whoever called the pod decides when it leaves */
  stayAfterDrop = false;
  /** Not a general use pod: setStyle() never renames it. Every pod has it, so no pod is ever renamed by its style */
  specialised = true;

  override initialize() {
    super.initialize();
    this.setStyle(this.style, true);
  }

  override buildOverlays(): Overlay[] {
    // Invisible pods have no overlays
    if (this.style === PodStyle.Seethrough || this.style === PodStyle.Invisible) return [];
    return [{ icon: this.icon, state: `${this.iconState}_${this.opened ? "open" : "door"}`, layer: 0.1 }];
  }

  /** setStyle(): the icon state, name and description for a style */
  setStyle(chosenStyle: PodStyle, duringInit = false): void {
    // Choosing the style it already has (as the pod launcher can) makes it a CentCom pod
    if (!duringInit && this.style === chosenStyle) {
      // A CentCom pod asked to be a CentCom pod recursed here until BYOND's recursion limit ended the proc
      if (chosenStyle === PodStyle.Centcom) return;
      this.setStyle(PodStyle.Centcom);
      return;
    }
    this.style = chosenStyle;
    const [state, name, desc] = POD_STYLES[chosenStyle - 1];
    this.iconState = state;
    if (!this.adminNamed && !this.specialised) {
      this.name = name;
      this.desc = desc;
    }
    this.updateIcon();
  }

  /** tool_interact(): nothing to do with a bluespace pod, which is about to delete itself anyway */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.bluespace) return false;
    return super.attackBy(item, user, params);
  }

  /** Explosions don't touch us, as pods make explosions when they land, and neither do they touch what's inside */
  override exAct() {}
  override preventContentExplosion() {
    return true;
  }

  /** Supply pods can't be opened by hand */
  override toggle() {
    return false;
  }
  override attackHand() {
    return true;
  }
  /** Struggling inside only calls open() without a holder, which does nothing */
  override relaymove() {}
  override async containerResist() {}

  /** handleReturningClose(): close over everything on the holder's turf and rise away */
  handleReturningClose(holder: Movable, returnToBay: boolean): void {
    this.opened = false;
    (holder as Movable & PodHolder).setClosed?.();
    const T = holder.getTurf();
    for (const O of [...(T?.contents ?? [])]) {
      if (O === holder || !(O instanceof Movable)) continue;
      // No ghosts, and nothing the cargo shuttle won't carry, but mobs come along
      if ((O instanceof Mob && !(O instanceof Living)) || (isBlacklistedCargoType(O) && !(O instanceof Living))) continue;
      O.forceMove(holder);
    }
    if (T) dropPodRising(this, T);
    this.reversing = false;
    // So the pod doesn't stay at CentCom forever
    this.bluespace = true;
    if (returnToBay) {
      // The original moved the holder into the bay area itself, which isn't on any turf: get_turf() is null there
      holder.forceMove(null);
      this.open(holder, false, true);
      return;
    }
    this.audibleMessage("<span class='notice'>The pod hisses, closing quickly and launching itself away from the station.</span>");
    this.stayAfterDrop = false;
    this.specialisedPod(holder);
  }

  /** specialisedPod(): what specialised pods do once they've closed */
  specialisedPod(_holder: Movable): void {}

  /** preOpen(): everything that happens as the pod hits the ground */
  async preOpen(): Promise<void> {
    const T = this.getTurf();
    const B = this.explosionSize;
    if (this.landingSound) T?.playSound(this.landingSound, this.soundVolume, false);
    for (const M of [...(T?.contents ?? [])]) {
      if (!(M instanceof Living)) continue;
      if (this.effectLimb && M instanceof Carbon) {
        for (const bodypart of [...M.bodyparts]) {
          // We don't want to kill them, just teach them a lesson
          if (bodypart.bodyPart !== HEAD && bodypart.bodyPart !== CHEST && bodypart.dismemberable) {
            bodypart.dismember();
            break;
          }
        }
      }
      if (this.effectOrgans && M instanceof Carbon) {
        for (const O of M.internalOrgans()) {
          const destination = T ? getEdgeTargetTurf(T, pick(ALL_DIRS)) : null;
          O.remove(M);
          O.forceMove(T);
          O.throwAt(destination, 2, 3);
          await sleep(1);
        }
        for (const bodypart of [...M.bodyparts]) {
          const destination = T ? getEdgeTargetTurf(T, pick(ALL_DIRS)) : null;
          if (bodypart.dismemberable) {
            bodypart.dismember();
            bodypart.throwAt(destination, 2, 3);
            await sleep(1);
          }
        }
      }
      if (this.effectGib) {
        // In case gib() doesn't work on them
        M.adjustBruteLoss(5000);
        M.gib();
      }
      M.adjustBruteLoss(this.damage);
    }
    if (B[0] + B[1] + B[2] + B[3] !== 0) explosion(this.getTurf(), B[0], B[1], B[2], null, true, this instanceof CentcomPod, B[3], this.effectQuiet);
    else if (!this.effectQuiet) this.playSound("explosion", this.landingSound ? 15 : 80, true);
    if (this.effectMissile) {
      // Opened, so deleting doesn't bother opening it
      this.opened = true;
      this.qdel();
    }
    if (this.style === PodStyle.Gondola) {
      // The delivery goes into a living gondola, and the pod waits in nullspace
      const benis = world.spawn<GondolaHolder>("/mob/living/simple_animal/pet/gondola/gondolapod", this.getTurf());
      benis.linkTo(this);
      for (const O of [...this.contents]) O.forceMove(benis);
      this.forceMove(null);
      this.addTimer(() => this.open(benis), this.openingDelay);
    } else if (this.style === PodStyle.Seethrough) this.open(this);
    else this.addTimer(() => this.open(this), this.openingDelay);
  }

  /** open(): out comes whatever the holder (this pod, or its gondola) is carrying */
  override open(holder: Atom | null, broken = false, forced = false): boolean {
    if (!holder || this.opened) return false;
    this.opened = true;
    const T = holder.getTurf();
    // A player controlled holder only opens when they choose to, or when it's destroyed
    if (holder instanceof Mob && holder.userkey && !forced && !broken) return false;
    if (this.openingSound) T?.playSound(this.openingSound, this.soundVolume, false);
    (holder as Atom & PodHolder).setOpened?.();
    if (this.style === PodStyle.Seethrough) this.updateIcon();
    for (const O of [...holder.contents]) O.forceMove(T);
    if (!this.effectQuiet && !this.openingSound && this.style !== PodStyle.Seethrough) T?.playSound(this.openSound, 15, true, -3);
    // Opening because it was destroyed: that's all
    if (broken) return true;
    if (this.style === PodStyle.Seethrough) this.depart(this);
    // Departing is otherwise left to whoever called the pod
    else if (!this.stayAfterDrop) this.addTimer(() => this.depart(holder), this.departureDelay);
    return true;
  }

  /** depart(): reversing pods fly back up; bluespace pods delete themselves and their holder */
  depart(holder: Atom): void {
    if (this.leavingSound) holder.getTurf()?.playSound(this.leavingSound, this.soundVolume, false);
    if (this.reversing) this.close(holder);
    else if (this.bluespace) {
      if (!this.effectQuiet && this.style !== PodStyle.Invisible && this.style !== PodStyle.Seethrough) doSparks(5, true, holder);
      this.qdel();
      if (holder !== this) holder.qdel();
    }
  }

  override close(holder: Atom | null): boolean {
    return super.close(holder instanceof Mob ? holder : null);
  }

  setOpened(): void {
    this.updateIcon();
  }
  setClosed(): void {
    this.updateIcon();
  }

  override destroy() {
    // Dump our contents by opening up
    this.open(this, true);
    // closet/Destroy(): dump_contents()
    for (const AM of [...this.contents]) AM.forceMove(this.loc);
    super.destroy();
  }
}
registerType("/obj/structure/closet/supplypod", SupplyPod);
registerType("/obj/structure/closet/supplypod/bluespacepod", SupplyPod);

/** /obj/structure/closet/supplypod/centcompod: the pod launcher's pods, which return to their bay when reversing */
export class CentcomPod extends SupplyPod {
  override type = "/obj/structure/closet/supplypod/centcompod";
  override close(holder: Atom | null): boolean {
    if (holder instanceof Movable) this.handleReturningClose(holder, true);
    return true;
  }
}
registerType("/obj/structure/closet/supplypod/centcompod", CentcomPod);

/** /obj/structure/closet/supplypod/extractionpod: picks up whoever is put inside and takes them to the holding facility */
export class ExtractionPod extends SupplyPod {
  override type = "/obj/structure/closet/supplypod/extractionpod";
  /** COMSIG_ATOM_ENTERED: whoever called the pod hears what goes inside */
  private readonly enteredListeners: ((pod: ExtractionPod, thing: Movable) => void)[] = [];

  onEntered(listener: (pod: ExtractionPod, thing: Movable) => void): void {
    this.enteredListeners.push(listener);
  }

  override entered(thing: Movable, oldLoc: Atom | null): void {
    super.entered(thing, oldLoc);
    for (const listener of [...this.enteredListeners]) listener(this, thing);
  }

  /** send_up(): close over whatever is on the turf and launch away from the station */
  sendUp(holder: Movable = this): void {
    if (this.leavingSound) holder.getTurf()?.playSound(this.leavingSound, this.soundVolume, false);
    this.handleReturningClose(holder, false);
  }

  /** Land in the holding facility, and let everyone out */
  override specialisedPod(holder: Movable): void {
    // pick() from an empty list was a runtime, which left the pod closed where it was
    const facility = holdingFacility();
    if (!facility.length) return;
    holder.forceMove(pick(facility));
    this.open(holder, false, true);
  }
}
registerType("/obj/structure/closet/supplypod/extractionpod", ExtractionPod);

/** What a gondola pod's gondola does for the pod (gondolapod.dm) */
interface GondolaHolder extends Mob {
  linkTo(pod: SupplyPod): void;
}

/** GLOB.holdingfacility: where captured people are kept, marked by landmarks at Central Command */
export function holdingFacility(): Turf[] {
  const out: Turf[] = [];
  for (const L of world.atoms.values()) {
    if (!L.isType("/obj/effect/landmark/holding_facility")) continue;
    const T = L.getTurf();
    if (T) out.push(T);
  }
  return out;
}

/** DPfall: the falling pod, coming in from 400 pixels out at an angle; a see-through pod shows its contents instead */
function dropPodFalling(pod: SupplyPod, T: Turf, angle: number): void {
  const duration = pod.fallDuration * 100;
  if (pod.style === PodStyle.Seethrough) {
    for (const O of pod.contents) world.fx({ kind: "flick", icon: O.icon, state: O.iconState, x: T.x, y: T.y, duration, fall: angle }, T);
  } else if (pod.style !== PodStyle.Invisible) world.fx({ kind: "flick", icon: pod.icon, state: `${pod.iconState}_falling`, x: T.x, y: T.y, duration, fall: angle }, T);
}

/** The DPfall a closing pod rises away as, 200 pixels up over a second */
function dropPodRising(pod: SupplyPod, T: Turf): void {
  if (pod.style === PodStyle.Seethrough) {
    for (const O of pod.contents) world.fx({ kind: "flick", icon: O.icon, state: O.iconState, x: T.x, y: T.y, duration: 1000, rise: true }, T);
  } else if (pod.style !== PodStyle.Invisible) world.fx({ kind: "flick", icon: pod.icon, state: `${pod.iconState}_falling`, x: T.x, y: T.y, duration: 1000, rise: true }, T);
}

/** /obj/effect/DPtarget: the landing marker, which brings the pod down on itself */
export class DropPodTarget extends Effect {
  override type = "/obj/effect/DPtarget";
  /** The pod that will land on this target */
  pod: SupplyPod | null = null;

  /** Initialize(mapload, podParam, single_order): a pod path is made into a pod; an order or a movable goes inside */
  launch(podParam: string | SupplyPod, singleOrder: SupplyOrder | Movable | null = null): void {
    const pod = typeof podParam === "string" ? world.spawn<SupplyPod>(podParam, null) : podParam;
    this.pod = pod;
    if (singleOrder instanceof Movable) singleOrder.forceMove(pod);
    else if (singleOrder) singleOrder.generate(pod);
    // Mobs wait in the target, so they can see where they're about to land rather than sitting in nullspace
    for (const M of [...pod.contents]) if (M instanceof Living) M.forceMove(this);
    // You ain't going nowhere, kid
    if (pod.effectStun) for (const M of [...(this.getTurf()?.contents ?? [])]) if (M instanceof Living) M.stun(pod.landingDelay + 10, true);
    if (pod.effectStealth) this.iconState = "";
    // The default falling sound is a little long, so a landing quicker than it gets the short one
    if (pod.fallDuration === POD_FALL_DURATION && pod.landingDelay + pod.fallDuration < pod.fallingSoundLength) {
      pod.fallingSoundLength = SHORT_FALLING_SOUND_LENGTH;
      pod.fallingSound = SHORT_FALLING_SOUND;
    }
    let soundStartTime = pod.landingDelay - pod.fallingSoundLength + pod.fallDuration;
    if (soundStartTime < 0) soundStartTime = 1;
    if (!pod.effectQuiet) this.addTimer(() => this.playSound(pod.fallingSound, pod.soundVolume, true, 6), soundStartTime);
    this.addTimer(() => this.beginLaunch(pod.effectCircle), pod.landingDelay);
  }

  /** beginLaunch(): the pod falls, at an angle, turned to match */
  private beginLaunch(effectCircle: boolean): void {
    const pod = this.pod!;
    const T = this.getTurf();
    const angle = effectCircle ? rand(0, 360) : rand(70, 110);
    const rad = (angle * Math.PI) / 180;
    const rotation = getPixelAngle(Math.sin(rad) * 400, Math.cos(rad) * 400);
    if (T) dropPodFalling(pod, T, angle);
    // The real pod is turned the same way, which shows once it lands
    pod.turn = (((pod.turn + rotation) % 360) + 360) % 360;
    this.addTimer(() => void this.endLaunch(), pod.fallDuration);
  }

  /** endLaunch(): the real pod lands, with the mobs that waited in the target back inside */
  private async endLaunch(): Promise<void> {
    const pod = this.pod!;
    pod.updateIcon();
    pod.forceMove(this.loc);
    for (const M of [...this.contents]) if (M instanceof Living) M.forceMove(pod);
    await pod.preOpen();
    this.qdel();
  }
}
registerType("/obj/effect/DPtarget", DropPodTarget);

/** new /obj/effect/DPtarget(turf, pod, single_order): launch a pod (a path or a pod) at a turf */
export function launchPod(at: Turf | null, podParam: string | SupplyPod, singleOrder: SupplyOrder | Movable | null = null): DropPodTarget {
  const target = world.spawn<DropPodTarget>("/obj/effect/DPtarget", at);
  target.launch(podParam, singleOrder);
  return target;
}

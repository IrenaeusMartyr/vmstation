// The chronosuit, ported from modules/clothing/spacesuits/chronosuit.dm. With its helmet on, activating it detaches
// the wearer's view into time-bluespace: they steer a remote view around, and when it stops (or they press Teleport
// Now) they phase across to it, leaving behind whatever wasn't strapped down. An EMP or losing the helmet tears them
// out of the walk.
import { Helmet } from "./uniforms";
import { Effect } from "../effects/effects";
import { TimerFlag, deltimer, type TimerId } from "../../engine/datum";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob, NODROP, Stat } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { dirOffset } from "@vmstation/shared";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Human, type SlotName } from "../mobs/human";
import { Clothing } from "./items";

const e = escapeHtml;
const CHRONO_ICON = "icons/mob/actions/actions_minor_antag";
/** What the time-bluespace walk doesn't leave behind */
const CHRONOSAFE_ITEMS = ["/obj/item/chrono_eraser", "/obj/item/gun/energy/chrono_gun"];
/** The slots whose contents are exposed during the walk, besides the hands */
const NONSAFE_SLOTS: SlotName[] = ["belt", "back"];
/** The blue of time-bluespace */
const CHRONO_BLUE = "#00ccee";

/** /obj/item/clothing/head/helmet/space/chronos */
export class ChronoHelmet extends Helmet {
  override type = "/obj/item/clothing/head/helmet/space/chronos";
  suit: ChronoSuit | null = null;

  override dropped(user: Mob): void {
    this.suit?.deactivate(true, true);
    super.dropped(user);
  }

  override destroy(): void {
    this.suit?.deactivate(true, true);
    super.destroy();
  }
}

/** /obj/item/clothing/suit/space/chronos */
export class ChronoSuit extends Clothing {
  override type = "/obj/item/clothing/suit/space/chronos";
  helmet: ChronoHelmet | null = null;
  camera: ChronosCam | null = null;
  activating = false;
  activated = false;
  teleporting = false;
  /** Deciseconds between toggles */
  readonly cooldowntime = 50;
  private cooldown = 0;
  /** phase_timer_id */
  private phaseTimer: TimerId | null = null;
  /** The items this suit made undroppable, to let go of again */
  private readonly heldFast = new Set<Item>();

  private get wearer(): Human | null {
    return this.loc instanceof Human && this.loc.slots.wear_suit === this ? this.loc : null;
  }

  /** The toggle button, and Teleport Now while active */
  override equipped(user: Mob, slot: string): void {
    super.equipped(user, slot);
    user.addAction({ id: `chronosuit_${this.id}`, name: "Toggle", icon: this.icon, state: this.iconState, use: () => this.uiActionClick() });
  }

  override dropped(user: Mob): void {
    if (this.activated) this.deactivate();
    user.removeAction(`chronosuit_${this.id}`);
    super.dropped(user);
  }

  override destroy(): void {
    if (this.activated) this.deactivate();
    super.destroy();
  }

  /** ui_action_click() */
  private uiActionClick(): void {
    if (this.cooldown > Date.now() || this.teleporting || this.activating) return;
    if (!this.activated) this.activate();
    else this.deactivate();
  }

  override empAct(severity: number): void {
    super.empAct(severity);
    if (severity !== 1) return;
    const user = this.wearer;
    if (this.activated && user) {
      user.toChat("<span class='danger'>E:FATAL:RAM_READ_FAIL<br>E:FATAL:STACK_EMPTY<br>E:FATAL:READ_NULL_POINT<br>E:FATAL:PWR_BUS_OVERLOAD</span>");
      user.toChat(`<span class='userdanger'>An electromagnetic pulse disrupts your ${e(this.name)} and violently tears you out of time-bluespace!</span>`);
      user.emote("scream");
    }
    this.deactivate(true, true);
  }

  /** new_camera(): the remote view starts on the wearer */
  private newCamera(user: Human): void {
    this.camera?.qdel();
    const camera = world.spawn<ChronosCam>("/obj/effect/chronos_cam", user);
    camera.holder = user;
    camera.chronosuit = this;
    this.camera = camera;
    user.resetPerspective(camera);
    user.setMachine(camera);
    user.remoteControl = camera;
  }

  /** Make an item undroppable for the walk, remembering it was this suit that did */
  private holdFast(I: Item): void {
    if (I.itemFlags & NODROP) return;
    I.itemFlags |= NODROP;
    this.heldFast.add(I);
  }

  private letGo(I: Item): void {
    if (!this.heldFast.delete(I)) return;
    I.itemFlags &= ~NODROP;
  }

  private clearPhaseTimer(): void {
    deltimer(this.phaseTimer);
    this.phaseTimer = null;
  }

  private nextPhase(fn: () => void, deciseconds: number): void {
    this.phaseTimer = this.addTimer(fn, deciseconds, TimerFlag.Stoppable);
  }

  /** finish_chronowalk() */
  private finishChronowalk(user: Human | null = this.loc instanceof Human ? this.loc : null, toTurf: Turf | null = null): void {
    this.clearPhaseTimer();
    if (!user) return;
    if (toTurf) user.forceMove(toTurf);
    user.stunnedUntil = 0;
    user.updateMobility();
    user.nextMove = 0;
    user.alpha = 255;
    user.color = null;
    user.notransform = false;
    user.anchored = false;
    this.teleporting = false;
    for (const I of [...this.heldFast]) if (I !== this && I !== this.helmet) this.letGo(I);
    if (this.camera) {
      this.camera.forceMove(user);
      user.resetPerspective(this.camera);
    }
  }

  /** chronowalk(): phase across to wherever the view is */
  chronowalk(location: Atom): void {
    const user = this.wearer;
    if (!this.activated || this.teleporting || !user || !user.loc || !location.loc || user.stat !== Stat.Conscious) return;
    this.teleporting = true;
    const fromTurf = user.getTurf();
    const toTurf = location.getTurf();
    if (!fromTurf || !toTurf) {
      this.teleporting = false;
      return;
    }
    const phaseInDs = Math.hypot(toTurf.x - fromTurf.x, toTurf.y - fromTurf.y) * 2;
    const exposed: (Item | null | undefined)[] = [...NONSAFE_SLOTS.map((slot) => user.slots[slot]), user.getActiveHeld(), user.getInactiveHeld()];
    for (const I of exposed) {
      if (!I || CHRONOSAFE_ITEMS.includes(I.type) || I.itemFlags & NODROP) continue;
      user.unequip(I, true);
      I.forceMove(fromTurf);
      user.toChat(`<span class='notice'>Your ${e(I.name)} got left behind.</span>`);
    }
    user.extinguish();
    for (const I of [user.getActiveHeld(), user.getInactiveHeld()]) if (I) this.holdFast(I);
    user.changeNextMove(8 + phaseInDs);
    user.notransform = true;
    user.anchored = true;
    // Stunned for as long as the walk takes
    user.stunnedUntil = Infinity;
    user.updateMobility();
    user.color = CHRONO_BLUE;
    this.nextPhase(() => this.phase2(user, toTurf, phaseInDs), 3);
  }

  /** phase_2(): fading out of time */
  private phase2(user: Human, toTurf: Turf, phaseInDs: number): void {
    if (!this.teleporting || !this.activated) return this.finishChronowalk(user, toTurf);
    user.alpha = 0;
    this.nextPhase(() => this.phase3(user, toTurf, phaseInDs), 2);
  }

  /** phase_3(): across, slowly coming back */
  private phase3(user: Human, toTurf: Turf, phaseInDs: number): void {
    if (!this.teleporting || !this.activated) return this.finishChronowalk(user, toTurf);
    user.forceMove(toTurf);
    user.alpha = 255;
    user.color = CHRONO_BLUE;
    this.nextPhase(() => this.phase4(user, toTurf), phaseInDs);
  }

  /** phase_4() */
  private phase4(user: Human, toTurf: Turf): void {
    if (!this.teleporting || !this.activated) return this.finishChronowalk(user, toTurf);
    user.color = "#ffffff";
    this.nextPhase(() => this.finishChronowalk(user, toTurf), 3);
  }

  /** process(): once the view stops moving, walk to it */
  process(): unknown {
    if (!this.activated) return PROCESS_KILL;
    const user = this.wearer;
    if (!user) return undefined;
    const camera = this.camera;
    if (!camera || user.remoteControl !== camera) {
      this.newCamera(user);
      return undefined;
    }
    if (!this.teleporting && camera.loc !== user && (camera.x !== user.x || camera.y !== user.y || camera.z !== user.z) && camera.phaseTime <= Date.now()) this.chronowalk(camera);
    return undefined;
  }

  /** activate(): boot into time-bluespace, if the helmet is there */
  private activate(): void {
    if (this.activating || this.activated || this.teleporting) return;
    this.activating = true;
    const user = this.wearer;
    if (user) {
      user.toChat("<br>ChronosuitMK4 login: root");
      user.toChat("Password:<br>");
      user.toChat("root@ChronosuitMK4# chronowalk4 --start<br>");
      const head = user.slots.head;
      if (head instanceof ChronoHelmet) {
        user.toChat("[ <span style='color: #00ff00;'>ok</span> ] Mounting /dev/helm");
        this.helmet = head;
        this.holdFast(head);
        head.suit = this;
        this.holdFast(this);
        user.toChat("[ <span style='color: #00ff00;'>ok</span> ] Starting brainwave scanner");
        user.toChat("[ <span style='color: #00ff00;'>ok</span> ] Starting ui display driver");
        user.toChat("[ <span style='color: #00ff00;'>ok</span> ] Initializing chronowalk4-view");
        this.newCamera(user);
        SSobj.processing.add(this);
        this.activated = true;
      } else {
        user.toChat("[ <span style='color: #ff0000;'>fail</span> ] Mounting /dev/helm");
        user.toChat("<span style='color: #ff0000;'><b>FATAL: </b>Unable to locate /dev/helm. <b>Aborting...</b></span>");
      }
      user.addAction({
        id: `chrono_teleport_${this.id}`,
        name: "Teleport Now",
        icon: CHRONO_ICON,
        state: "chrono_phase",
        isAvailable: (m) => m.stat === Stat.Conscious && this.activated && !!this.camera && !this.teleporting,
        use: (m) => {
          if (m.stat === Stat.Conscious && this.activated && this.camera && !this.teleporting) this.chronowalk(this.camera);
        },
      });
    }
    this.cooldown = Date.now() + this.cooldowntime * 100;
    this.activating = false;
  }

  /** deactivate(): out of time-bluespace; forced out mid-walk is a hard landing */
  deactivate(force = false, silent = false): void {
    if (!this.activated || (this.teleporting && !force)) return;
    this.activating = true;
    const user = this.loc instanceof Human ? this.loc : null;
    const hardLanding = this.teleporting && force;
    this.letGo(this);
    this.cooldown = Date.now() + this.cooldowntime * 1.5 * 100;
    this.activated = false;
    this.activating = false;
    this.finishChronowalk();
    if (user) {
      user.removeAction(`chrono_teleport_${this.id}`);
      if (user.slots.wear_suit === this) {
        if (hardLanding) {
          user.electrocuteAct(35, this, 1, true);
          user.paralyze(200);
        }
        if (!silent) {
          user.toChat("<br>root@ChronosuitMK4# chronowalk4 --stop<br>");
          if (this.camera) user.toChat("[ <span style='color: #ff5500;'>ok</span> ] Sending TERM signal to chronowalk4-view");
          if (this.helmet) {
            user.toChat("[ <span style='color: #ff5500;'>ok</span> ] Stopping ui display driver");
            user.toChat("[ <span style='color: #ff5500;'>ok</span> ] Stopping brainwave scanner");
            user.toChat("[ <span style='color: #ff5500;'>ok</span> ] Unmounting /dev/helmet");
          }
          user.toChat("logout");
        }
      }
    }
    if (this.helmet) {
      this.letGo(this.helmet);
      this.helmet.suit = null;
      this.helmet = null;
    }
    if (this.camera) {
      const camera = this.camera;
      this.camera = null;
      camera.qdel();
    }
  }
}

/** /obj/effect/chronos_cam: the view the wearer steers around */
export class ChronosCam extends Effect {
  override type = "/obj/effect/chronos_cam";
  override density = false;
  override anchored = true;
  holder: Human | null = null;
  chronosuit: ChronoSuit | null = null;
  /** When the view last moved, plus the time it has to sit still before the walk */
  phaseTime = 0;
  /** Deciseconds the view has to stay put */
  readonly phaseTimeLength = 3;

  override initialize(): void {
    super.initialize();
    // INVISIBILITY_ABSTRACT
    this.invisibility = 101;
    this.mouseOpacity = 0;
  }

  /** relaymove(): the movement keys move the view */
  remoteMove(user: Mob, dir: number): void {
    const holder = this.holder;
    if (!holder) {
      this.qdel();
      return;
    }
    if (user !== holder) return;
    if (this.loc === user || user.eye !== this) {
      this.forceMove(user.getTurf());
      user.setMachine(this);
      user.resetPerspective(this);
    }
    const here = this.getTurf();
    if (!here) return;
    const [dx, dy] = dirOffset(dir);
    const step = world.turfAt(here.x + dx, here.y + dy, here.z);
    if (step) this.forceMove(step);
    if (this.x === holder.x && this.y === holder.y && this.z === holder.z) {
      this.forceMove(user);
      user.resetPerspective(null);
    }
    this.phaseTime = Date.now() + this.phaseTimeLength * 100;
  }

  /** check_eye(): only its holder looks through it */
  checkEye(user: Mob): void {
    if (user === this.holder) return;
    user.unsetMachine();
    this.qdel();
  }

  /** on_unset_machine() */
  onUnsetMachine(user: Mob): void {
    user.resetPerspective(null);
  }

  override destroy(): void {
    const holder = this.holder;
    if (holder) {
      if (holder.remoteControl === this) holder.remoteControl = null;
      if (holder.machine === this) holder.unsetMachine();
      if (holder.eye === this) holder.resetPerspective(null);
    }
    super.destroy();
  }
}

registerType("/obj/item/clothing/head/helmet/space/chronos", ChronoHelmet);
registerType("/obj/item/clothing/suit/space/chronos", ChronoSuit);
registerType("/obj/effect/chronos_cam", ChronosCam);

// Quantum pads (game/machinery/quantum_pad.dm, game/objects/items/devices/quantum_keycard.dm). A pad sends everything
// standing on it to its linked pad, by do_teleport on the quantum channel, after a charge-up; then it recharges.
// Links are one-way and made with a multitool; mapped pads find their partner by id, and a quantum keycard can stand
// in for the linked pad.
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery, NOPOWER } from "./machinery";
import { partRating } from "./construction";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { doSparks } from "../effects/effects";
import { doTeleport, TELEPORT_CHANNEL_QUANTUM } from "../effects/teleport";
import { addFingerprint } from "../forensics";
import { displayTimeText } from "../util";

const e = escapeHtml;
const TELEPORT_COOLDOWN = 40000;
const TELEPORT_SPEED = 5000;

/** Pads placed on the map, by map_pad_id (mapped_quantum_pads) */
const mappedQuantumPads = new Map<string, QuantumPad>();

export class QuantumPad extends Machinery {
  override type = "/obj/machinery/quantumpad";
  /** 30 seconds base due to base parts */
  teleportCooldown = TELEPORT_COOLDOWN;
  teleportSpeed = TELEPORT_SPEED;
  private lastTeleport = -Infinity;
  /** Charging up to send */
  teleporting = false;
  private powerEfficiency = 1;
  linkedPad: QuantumPad | null = null;
  /** map_pad_id: what's my name */
  mapPadId = "";
  /** map_pad_link_id: who's my friend */
  mapPadLinkId = "";

  override initialize() {
    super.initialize();
    if (this.mapPadId) {
      mappedQuantumPads.set(this.mapPadId, this);
    }
  }

  override destroy() {
    if (mappedQuantumPads.get(this.mapPadId) === this) {
      mappedQuantumPads.delete(this.mapPadId);
    }
    super.destroy();
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    out.push(`<span class='notice'>It is ${this.linkedPad ? "currently" : "not"} linked to another pad.</span>`);
    if (!this.panelOpen) {
      out.push("<span class='notice'>The panel is <i>screwed</i> in, obstructing the linking device.</span>");
    } else {
      out.push("<span class='notice'>The <i>linking</i> device is now able to be <i>scanned<i> with a multitool.</span>");
    }
    return out;
  }

  refreshParts(): void {
    this.powerEfficiency = partRating(this, "/obj/item/stock_parts/capacitor");
    const E = partRating(this, "/obj/item/stock_parts/manipulator");
    this.teleportSpeed = TELEPORT_SPEED - E * 1000;
    this.teleportCooldown = TELEPORT_COOLDOWN - E * 10000;
  }

  override updateIconState() {
    this.iconState = this.panelOpen ? "pad-idle-o" : "qpad-idle";
  }

  /** The open panel saves the pad to the multitool's buffer; closed, the pad links to the one in the buffer */
  override multitoolAct(user: Mob, tool: Item): boolean {
    const M = tool as Item & { buffer?: unknown };
    if (this.panelOpen) {
      M.buffer = this;
      user.toChat(`<span class='notice'>You save the data in ${e(tool.name)}'s buffer. It can now be saved to pads with closed panels.</span>`);
      return true;
    }
    if (!(M.buffer instanceof QuantumPad)) {
      user.toChat(`<span class='warning'>There is no quantum pad data saved in ${e(tool.name)}'s buffer!</span>`);
      return true;
    }
    if (M.buffer === this) {
      user.toChat("<span class='warning'>You cannot link a pad to itself!</span>");
      return true;
    }
    this.linkedPad = M.buffer;
    user.toChat(`<span class='notice'>You link ${e(this.name)} to the one in ${e(tool.name)}'s buffer.</span>`);
    return true;
  }

  override attackBy(I: Item, user: Mob): boolean | Promise<boolean> {
    if (I instanceof QuantumKeycard) {
      if (I.qpad) {
        user.toChat(`<span class='notice'>You insert ${e(I.name)} into ${e(this.name)}'s card slot, activating it.</span>`);
        this.interact(user, I.qpad);
        return true;
      }
      user.toChat(`<span class='notice'>You insert ${e(I.name)} into ${e(this.name)}'s card slot, initiating the link procedure.</span>`);
      return user.doAfter(4000, this).then((ok) => {
        if (ok) {
          user.toChat(`<span class='notice'>You complete the link between ${e(I.name)} and ${e(this.name)}.</span>`);
          I.qpad = this;
          I.updateIcon();
        }
        return true;
      });
    }
    return super.attackBy(I, user);
  }

  override attackHand(user: Mob): boolean {
    this.interact(user);
    return true;
  }

  /** interact(): checks the target pad and the cooldowns, then starts the charge-up */
  interact(user: Mob, targetPad: QuantumPad | null = this.linkedPad): void {
    if (!targetPad || targetPad.destroyed) {
      if (!this.mapPadLinkId || !this.initMappedLink()) {
        user.toChat("<span class='warning'>Target pad not found!</span>");
        return;
      }
      targetPad = this.linkedPad!;
    }
    if (world.time < this.lastTeleport + this.teleportCooldown) {
      user.toChat(`<span class='warning'>${e(this.name)} is recharging power. Please wait ${displayTimeText(this.lastTeleport + this.teleportCooldown - world.time)}.</span>`);
      return;
    }
    if (this.teleporting) {
      user.toChat(`<span class='warning'>${e(this.name)} is charging up. Please wait.</span>`);
      return;
    }
    if (targetPad.teleporting) {
      user.toChat("<span class='warning'>Target pad is busy. Please wait.</span>");
      return;
    }
    if (targetPad.stat & NOPOWER) {
      user.toChat("<span class='warning'>Target pad is not responding to ping.</span>");
      return;
    }
    addFingerprint(this, user);
    this.doTeleport(user, targetPad);
  }

  private sparks(): void {
    doSparks(5, true, this, "/obj/effect/particle_effect/sparks/quantum");
  }

  override attackGhost(ghost: Mob): boolean {
    if (super.attackGhost(ghost)) {
      return true;
    }
    if (!this.linkedPad && this.mapPadLinkId) {
      this.initMappedLink();
    }
    if (this.linkedPad) {
      ghost.forceMove(this.linkedPad.getTurf());
    }
    return true;
  }

  /** doteleport(): after the charge-up, everything on the pad that isn't anchored goes to the target pad */
  private doTeleport(user: Mob, targetPad: QuantumPad): void {
    this.playSound("sound/weapons/flash.ogg", 25, true);
    this.teleporting = true;
    this.addTimer(() => {
      if (this.stat & NOPOWER) {
        user.toChat(`<span class='warning'>${e(this.name)} is unpowered!</span>`);
        this.teleporting = false;
        return;
      }
      if (targetPad.destroyed || targetPad.stat & NOPOWER) {
        user.toChat("<span class='warning'>Linked pad is not responding to ping. Teleport aborted.</span>");
        this.teleporting = false;
        return;
      }
      this.teleporting = false;
      this.lastTeleport = world.time;
      // use a lot of power
      this.usePowerOnce(10000 / this.powerEfficiency);
      this.sparks();
      targetPad.sparks();
      this.flick("qpad-beam");
      this.playSound("sound/weapons/emitter2.ogg", 25, true, 3, { falloff: 5 });
      targetPad.flick("qpad-beam");
      targetPad.playSound("sound/weapons/emitter2.ogg", 25, true, 3, { falloff: 5 });
      const here = this.getTurf();
      const there = targetPad.getTurf();
      if (!here || !there) {
        return;
      }
      for (const ROI of [...here.contents]) {
        if (!(ROI instanceof Movable) || ROI.destroyed || ROI === this) {
          continue;
        }
        // if is anchored, don't let through
        if (ROI.anchored) {
          if (ROI instanceof Living) {
            // only TP living mobs buckled to non anchored items
            if (!ROI.buckledTo || ROI.buckledTo.anchored) {
              continue;
            }
          } else if (!(ROI instanceof Observer)) { // Don't TP ghosts
            continue;
          }
        }
        doTeleport(ROI, there, { forceMove: true, noEffects: true, channel: TELEPORT_CHANNEL_QUANTUM });
      }
    }, this.teleportSpeed);
  }

  private initMappedLink(): boolean {
    const link = mappedQuantumPads.get(this.mapPadLinkId);
    if (link) {
      this.linkedPad = link;
      return true;
    }
    return false;
  }
}

/** /obj/item/quantum_keycard: makes any pad send to the pad it was linked to */
export class QuantumKeycard extends Item {
  override type = "/obj/item/quantum_keycard";
  qpad: QuantumPad | null = null;

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.qpad) {
      out.push("It's currently linked to a quantum pad.");
      out.push("<span class='notice'>Alt-click to unlink the keycard.</span>");
    } else {
      out.push(`<span class='notice'>Insert ${e(this.name)} into an active quantum pad to link it.</span>`);
    }
    return out;
  }

  override altClick(user: Mob): boolean {
    if (!(user instanceof Living) || user.incapacitated() || !(user.adjacent(this) || user.holds(this))) {
      return false;
    }
    user.toChat(`<span class='notice'>You start pressing ${e(this.name)}'s unlink button...</span>`);
    void user.doAfter(4000, this).then((ok) => {
      if (ok) {
        user.toChat("<span class='notice'>The keycard beeps twice and disconnects the quantum link.</span>");
        this.qpad = null;
        this.updateIcon();
      }
    });
    return true;
  }

  override updateIconState() {
    this.iconState = this.qpad ? "quantum_keycard_on" : "quantum_keycard";
  }
}

registerType("/obj/machinery/quantumpad", QuantumPad);
registerType("/obj/item/quantum_keycard", QuantumKeycard);

// Support (guardian/types/support.dm): heals in its healing mode, and warps things to its bluespace beacon
import { escapeHtml as e, ColourPriority, type Atom } from "../../../../engine/atom";
import { Intent } from "../../../../engine/mob";
import { Movable } from "../../../../engine/movable";
import { registerType } from "../../../../engine/registry";
import { world } from "../../../../engine/world";
import { addVerb } from "../../../verb_registry";
import { HudType } from "../../../huds";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../../../effects/teleport";
import { Structure } from "../../../objects/structures";
import { displayTimeText } from "../../../util";
import { Living } from "../../living";
import { Carbon } from "../../human";
import { Guardian } from "../guardian";

/** /mob/living/simple_animal/hostile/guardian/healer */
class SupportGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/healer";
  beacon: ReceivingPad | null = null;
  beaconCooldown = 0;
  toggle = false;

  /** Initialize(): GLOB.huds[DATA_HUD_MEDICAL_ADVANCED].add_hud_to(src) */
  dataHuds(): HudType[] {
    return [HudType.Medical];
  }

  override statTabs() {
    const tabs = super.statTabs();
    if (this.beaconCooldown >= world.time) tabs.find((t) => t.name === "Status")?.lines.push(["Beacon Cooldown Remaining", displayTimeText(this.beaconCooldown - world.time)]);
    return tabs;
  }

  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (this.isDeployed() && this.toggle && t instanceof Carbon) {
      const C = t;
      C.adjustBruteLoss(-5);
      C.adjustFireLoss(-5);
      C.adjustOxyLoss(-5);
      C.adjustToxLoss(-5);
      const H = world.spawn("/obj/effect/temp_visual/heal", C.getTurf());
      H.color = this.nameDatum.colour;
      if (C === this.summoner) this.updateHud();
    }
    return r;
  }

  override toggleMode() {
    if (this.loc !== this.summoner) {
      this.toChat("<span class='danger'><B>You have to be recalled to toggle modes!</span></B>");
      return;
    }
    if (this.toggle) {
      this.intent = Intent.Harm;
      this.speed = 0;
      this.damageCoeff = { brute: 0.7, fire: 0.7, tox: 0.7, clone: 0.7, stamina: 0, oxy: 0.7 };
      this.meleeDamageLower = 15;
      this.meleeDamageUpper = 15;
      this.toChat("<span class='danger'><B>You switch to combat mode.</span></B>");
      this.toggle = false;
    } else {
      this.intent = Intent.Help;
      this.speed = 100;
      this.damageCoeff = { brute: 1, fire: 1, tox: 1, clone: 1, stamina: 0, oxy: 1 };
      this.meleeDamageLower = 0;
      this.meleeDamageUpper = 0;
      this.toChat("<span class='danger'><B>You switch to healing mode.</span></B>");
      this.toggle = true;
    }
  }

  /** Beacon(): mark a floor as the beacon point, to warp targets to */
  placeBeacon() {
    if (this.beaconCooldown >= world.time) {
      this.toChat("<span class='danger'><B>Your power is on cooldown. You must wait five minutes between placing beacons.</span></B>");
      return;
    }
    const beaconLoc = this.loc?.getTurf() ?? null;
    if (!beaconLoc?.isType("/turf/open/floor")) return;
    if (this.beacon) {
      this.beacon.disappear();
      this.beacon = null;
    }
    this.beacon = world.spawn<ReceivingPad>("/obj/structure/receiving_pad", beaconLoc);
    this.beacon.addAtomColour(this.nameDatum.colour, ColourPriority.Fixed);
    this.toChat("<span class='danger'><B>Beacon placed! You may now warp targets and objects to it, including your user, via Alt+Click.</span></B>");
    this.beaconCooldown = world.time + 300000;
  }

  override altClickOn(A: Atom) {
    if (!(A instanceof Movable)) return;
    void this.warp(A);
  }

  private async warp(A: Movable) {
    if (this.loc === this.summoner) {
      this.toChat("<span class='danger'><B>You must be manifested to warp a target!</span></B>");
      return;
    }
    if (!this.beacon) {
      this.toChat("<span class='danger'><B>You need a beacon placed to warp things!</span></B>");
      return;
    }
    if (!this.adjacent(A)) {
      this.toChat("<span class='danger'><B>You must be adjacent to your target!</span></B>");
      return;
    }
    if (A.anchored) {
      this.toChat("<span class='danger'><B>Your target cannot be anchored!</span></B>");
      return;
    }
    const T = A.getTurf();
    if (this.beacon.z !== T?.z) {
      this.toChat("<span class='danger'><B>The beacon is too far away to warp to!</span></B>");
      return;
    }
    this.toChat(`<span class='danger'><B>You begin to warp ${e(A.name)}.</span></B>`);
    A.visibleMessage(`<span class='danger'>${e(A.name)} starts to glow faintly!</span>`, "<span class='userdanger'>You start to faintly glow, and you feel strangely weightless!</span>");
    this.doAttackAnimation(A);
    // now start the channel
    if (!(await this.doMob(A, 6000))) {
      this.toChat("<span class='danger'><B>You need to hold still!</span></B>");
      return;
    }
    world.spawn("/obj/effect/temp_visual/guardian/phase/out", T);
    if (A instanceof Living) A.flashAct();
    A.visibleMessage(`<span class='danger'>${e(A.name)} disappears in a flash of light!</span>`, "<span class='userdanger'>Your vision is obscured by a flash of light!</span>");
    doTeleport(A, this.beacon, { precision: 0, channel: TELEPORT_CHANNEL_BLUESPACE });
    world.spawn("/obj/effect/temp_visual/guardian/phase", A.getTurf());
  }
}

/** /obj/structure/receiving_pad */
class ReceivingPad extends Structure {
  override type = "/obj/structure/receiving_pad";

  disappear() {
    this.visibleMessage(`${e(this.name)} vanishes!`);
    this.qdel();
  }
}

addVerb({ name: "guardian_beacon", label: "Place Bluespace Beacon", category: "Guardian", available: (p) => p.mob instanceof SupportGuardian, run: (p) => (p.mob as SupportGuardian).placeBeacon() });

registerType("/mob/living/simple_animal/hostile/guardian/healer", SupportGuardian);
registerType("/obj/structure/receiving_pad", ReceivingPad);

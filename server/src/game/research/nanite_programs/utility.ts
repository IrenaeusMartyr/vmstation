// Programs that interact with other programs or nanites directly, or have other special purposes (nanite_programs/utility.dm)
import { world } from "../../../engine/world";
import { Stat, type Mob } from "../../../engine/mob";
import { prompts } from "../../input";
import { areaCoord, investigateLog, InvestigateSubject, keyName } from "../../investigate";
import { chemscan, healthScan } from "../../medical/medical";
import { Carbon, Human } from "../../mobs/human";
import { Living } from "../../mobs/living";
import { SimpleAnimal } from "../../mobs/simple";
import { pick, prob } from "../../util";
import { addNanites, monitored, naniteCommSignal, naniteCompatible, naniteOf, NaniteProgram, naniteSignal, promptCode, promptNumber, registerProgram, relays, type NaniteRelay } from "../nanites";

const NUTRITION_LEVEL_WELL_FED = 450;

/** Viral Replica */
class Viral extends NaniteProgram {
  syncPrograms = true;
  syncOverwrite = false;
  overwriteCloud = false;
  setCloudId = 0;
  override async setExtraSetting(user: Mob, setting: string) {
    if (setting === "Program Overwrite") {
      const type = await prompts.choose(user, `${this.name}: Choose what to do with the target's programs`, ["Overwrite", "Add To", "Ignore"]);
      if (!type) return;
      // "Ignore" is for only setting the cloud ID, and "Add To" so the target doesn't notice theirs are missing
      this.syncPrograms = type !== "Ignore";
      this.syncOverwrite = type === "Overwrite";
    } else if (setting === "Cloud Overwrite") {
      const type = await prompts.choose(user, `${this.name}: Choose what to do with the target's Cloud ID`, ["Overwrite", "Disable", "Keep"]);
      if (!type) return;
      const cloud = type === "Overwrite" ? await promptNumber(user, this.name, "Choose the Cloud ID to set on infected nanites (1-100)", 1, 100) : 0;
      if (cloud === null) return;
      this.overwriteCloud = type !== "Keep";
      this.setCloudId = cloud;
    }
  }
  override getExtraSetting(setting: string) {
    if (setting === "Program Overwrite") return !this.syncPrograms ? "Ignore" : this.syncOverwrite ? "Overwrite" : "Add To";
    if (setting === "Cloud Overwrite") return !this.overwriteCloud ? "None" : this.setCloudId || "Disable";
    return null;
  }
  protected override copyExtraSettingsTo(target: this) {
    target.overwriteCloud = this.overwriteCloud;
    target.setCloudId = this.setCloudId;
    target.syncPrograms = this.syncPrograms;
    target.syncOverwrite = this.syncOverwrite;
  }
  override activeEffect() {
    for (const M of [...world.inRange(this.host, 5)]) {
      if (M === this.host || !(M instanceof Living) || !prob(5)) continue;
      const theirs = naniteOf(M);
      if (this.syncPrograms) theirs?.sync(this.nanites!, this.syncOverwrite);
      if (this.overwriteCloud) theirs?.setCloud(this.setCloudId);
    }
  }
}

/** Monitoring */
class Monitoring extends NaniteProgram {
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    monitored.add(this.host);
    this.host.changed();
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    monitored.delete(this.host);
    this.host.changed();
  }
}

/** Host Scan */
class SelfScan extends NaniteProgram {
  scanType = "Medical";
  override async setExtraSetting(user: Mob, setting: string) {
    if (setting === "Scan Type") this.scanType = (await prompts.choose(user, `${this.name}: Choose the scan type`, ["Medical", "Chemical", "Nanite"])) ?? this.scanType;
  }
  override getExtraSetting(setting: string) {
    return setting === "Scan Type" ? this.scanType : null;
  }
  protected override copyExtraSettingsTo(target: this) {
    target.scanType = this.scanType;
  }
  override trigger() {
    if (!super.trigger()) return false;
    const host = this.host;
    if (host.stat === Stat.Dead) return true;
    if (this.scanType === "Medical") healthScan(host, host);
    else if (this.scanType === "Chemical") chemscan(host, host);
    else this.nanites!.scan(host, true);
    return true;
  }
}

/** Stealth */
class Stealth extends NaniteProgram {
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    this.nanites!.stealth = true;
    this.host.changed();
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    this.nanites!.stealth = false;
    this.host.changed();
  }
}

/** Relay: passes long-range signals on its channel to its host's nanites */
class Relay extends NaniteProgram implements NaniteRelay {
  relayChannel = 1;
  override async setExtraSetting(user: Mob, setting: string) {
    if (setting === "Relay Channel") this.relayChannel = (await promptCode(user, this.name, "Set the relay channel (1-9999):")) ?? this.relayChannel;
  }
  override getExtraSetting(setting: string) {
    return setting === "Relay Channel" ? this.relayChannel : null;
  }
  protected override copyExtraSettingsTo(target: this) {
    target.relayChannel = this.relayChannel;
  }
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    relays.add(this);
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    relays.delete(this);
  }
  private listens(channel: number) {
    return this.activated && !!this.hostMob && channel === this.relayChannel;
  }
  relaySignal(code: number, channel: number, source: string) {
    if (this.listens(channel)) naniteSignal(this.host, code, source);
  }
  relayCommSignal(commCode: number, channel: number, message: string) {
    if (this.listens(channel)) naniteCommSignal(this.host, commCode, message);
  }
}

/** Metabolic Synthesis: its use rate is negative, so it makes nanites */
class MetabolicSynthesis extends NaniteProgram {
  override checkConditions() {
    if (!(this.host instanceof Carbon) || this.host.nutrition <= NUTRITION_LEVEL_WELL_FED) return false;
    return super.checkConditions();
  }
  override activeEffect() {
    this.host.adjustNutrition(-0.5);
  }
}

/** Subdermal ID: syncs with the host's cumulative current access. Can potentially wipe existing access */
export class AccessProgram extends NaniteProgram {
  access: number[] = [];
  override trigger() {
    const host = this.host;
    const card = host instanceof Human ? host.slots.wear_id : host instanceof SimpleAnimal ? host.accessCard : null;
    this.access = [host.getActiveHeld(), host.getInactiveHeld(), card].flatMap((I) => I?.getAccess() ?? []);
    return true;
  }
}

/** Infective Exo-Locomotion */
class Spreading extends NaniteProgram {
  override activeEffect() {
    if (!prob(10)) return;
    const targets = world.mobsInView(this.host, 5).filter((M): M is Living => M !== this.host && M instanceof Living && naniteCompatible(M));
    if (!targets.length) return;
    const infectee = pick(targets);
    if (!prob(100 - infectee.getPermeabilityProtection() * 100)) return;
    // This will potentially take over existing nanites!
    addNanites(infectee, 10)?.sync(this.nanites!);
    investigateLog(infectee, `was infected by spreading nanites by ${keyName(this.host)} at ${areaCoord(infectee)}.`, InvestigateSubject.Nanites);
  }
}

/** Mitosis: 0.5 for every 50 nanites */
class Mitosis extends NaniteProgram {
  override activeEffect() {
    const nanites = this.nanites!;
    if (nanites.cloudId) return;
    const rate = Math.round(nanites.naniteVolume / 50) * 0.5;
    nanites.adjustNanites(rate);
    if (!prob(rate)) return;
    const fault = pick(nanites.programs);
    if (fault !== this) fault.softwareError();
  }
}

registerProgram("viral", Viral);
registerProgram("monitoring", Monitoring);
registerProgram("triggered/self_scan", SelfScan);
registerProgram("stealth", Stealth);
registerProgram("relay", Relay);
registerProgram("metabolic_synthesis", MetabolicSynthesis);
registerProgram("triggered/access", AccessProgram);
registerProgram("spreading", Spreading);
registerProgram("mitosis", Mitosis);

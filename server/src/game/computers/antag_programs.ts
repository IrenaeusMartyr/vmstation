// The Syndicate's NTNet software (modular_computers/file_system/programs/antagonist): the Revelation virus and the
// DoS traffic generator. The contractor uplink is with the contractor (antag/contractor.ts)
import type { Mob } from "../../engine/mob";
import { prompts } from "../input";
import { prob, sanitize } from "../util";
import { ntnet, NTNETSPEED_LOWSIGNAL, NTNETSPEED_HIGHSIGNAL, NTNETSPEED_ETHERNET, type NTNetRelay } from "./ntnet";
import { Program, registerProgram } from "./programs";

/** /datum/computer_file/program/revelation */
export class Revelation extends Program {
  static override path = "/datum/computer_file/program/revelation";
  override filename = "revelation";
  override filedesc = "Revelation";
  override programIconState = "hostile";
  override extendedDesc = "This virus can destroy hard drive of system it is executed on. It may be obfuscated to look like another non-malicious program. Once armed, it will destroy the system upon next execution.";
  override size = 13;
  override requiresNtnet = false;
  override availableOnNtnet = false;
  override availableOnSyndinet = true;
  override tguiId = "ntos_revelation";
  override uiStyle = "syndicate";
  override uiX = 400;
  override uiY = 250;
  armed = 0;

  override runProgram(user: Mob) {
    const ran = super.runProgram(user);
    if (this.armed) this.activate();
    return ran;
  }
  /** activate(): the drive goes, the casing's hurt, and the battery and recharger may blow */
  activate() {
    const computer = this.computer;
    if (!computer) return;
    computer.physicalAtom().visibleMessage(`<span class='notice'>${computer.theName(true)}'s screen brightly flashes and loud electrical buzzing is heard.</span>`);
    computer.enabled = false;
    computer.updateIcon();
    const hardDrive = computer.hardDrive();
    const batteryModule = computer.battery();
    const recharger = computer.recharger();
    hardDrive?.qdel();
    computer.takeDamage(25, "brute", null, false);
    // The spark systems are never set up, so their sparks go nowhere
    if (batteryModule && prob(25)) {
      batteryModule.qdel();
      computer.physicalAtom().visibleMessage(`<span class='notice'>${computer.theName(true)}'s battery explodes in rain of sparks.</span>`);
    }
    if (recharger && prob(50)) {
      recharger.qdel();
      computer.physicalAtom().visibleMessage(`<span class='notice'>${computer.theName(true)}'s recharger explodes in rain of sparks.</span>`);
    }
  }
  override async act(user: Mob, action: string, params: Record<string, unknown>) {
    const parent = await super.act(user, action, params);
    if (parent !== undefined) return parent;
    switch (action) {
      case "PRG_arm":
        this.armed = this.armed ? 0 : 1;
        break;
      case "PRG_activate":
        this.activate();
        break;
      case "PRG_obfuscate": {
        const newname = sanitize((await prompts.text(user, "", "Enter new program name: ", 1024)) ?? "");
        if (!newname) return undefined;
        this.filedesc = newname;
        break;
      }
    }
    return undefined;
  }
  override clone(rename = false): Program {
    const temp = super.clone(rename) as Revelation;
    temp.armed = this.armed;
    return temp;
  }
  override uiData() {
    const data = this.getHeaderData();
    data.armed = this.armed;
    return data;
  }
}

/** /datum/computer_file/program/ntnet_dos */
export class NtnetDos extends Program {
  static override path = "/datum/computer_file/program/ntnet_dos";
  override filename = "ntn_dos";
  override filedesc = "DoS Traffic Generator";
  override programIconState = "hostile";
  override extendedDesc = "This advanced script can perform denial of service attacks against NTNet quantum relays. The system administrator will probably notice this. Multiple devices can run this program together against same relay for increased effect";
  override size = 20;
  override requiresNtnet = true;
  override availableOnNtnet = false;
  override availableOnSyndinet = true;
  override tguiId = "ntos_net_dos";
  override uiStyle = "syndicate";
  override uiX = 400;
  override uiY = 250;
  target: NTNetRelay | null = null;
  dosSpeed = 0;
  error = "";
  executed = 0;

  override processTick() {
    this.dosSpeed = 0;
    switch (this.ntnetStatus) {
      case 1:
        this.dosSpeed = NTNETSPEED_LOWSIGNAL * 10;
        break;
      case 2:
        this.dosSpeed = NTNETSPEED_HIGHSIGNAL * 10;
        break;
      case 3:
        this.dosSpeed = NTNETSPEED_ETHERNET * 10;
        break;
    }
    if (this.target && this.executed) {
      this.target.dosOverload += this.dosSpeed;
      if (!this.target.isOperational()) {
        this.removeFromTarget();
        this.target = null;
        this.error = "Connection to destination relay lost.";
      }
    }
    return undefined;
  }
  private removeFromTarget() {
    const sources = this.target?.dosSources;
    const i = sources ? sources.indexOf(this) : -1;
    if (i >= 0) sources!.splice(i, 1);
  }
  override killProgram(forced = false) {
    if (this.target) this.removeFromTarget();
    this.target = null;
    this.executed = 0;
    return super.killProgram(forced);
  }
  override act(user: Mob, action: string, params: Record<string, unknown>) {
    const parent = super.act(user, action, params);
    if (parent !== undefined) return parent;
    switch (action) {
      case "PRG_target_relay":
        for (const R of ntnet.relays) if (`${R.uid}` === String(params.targid)) this.target = R;
        return true;
      case "PRG_reset":
        if (this.target) {
          this.removeFromTarget();
          this.target = null;
        }
        this.executed = 0;
        this.error = "";
        return true;
      case "PRG_execute":
        if (this.target) {
          this.executed = 1;
          this.target.dosSources.push(this);
          if (ntnet.intrusionDetectionEnabled) {
            const networkCard = this.computer!.networkCard()!;
            ntnet.addLog(`IDS WARNING - Excess traffic flood targeting relay ${this.target.uid} detected from device: ${networkCard.networkTag()}`);
            ntnet.intrusionDetectionAlarm = true;
          }
        }
        return true;
    }
    return undefined;
  }
  override uiData() {
    const data = this.getHeaderData();
    if (this.error) data.error = this.error;
    else if (this.target && this.executed) {
      data.target = 1;
      data.speed = this.dosSpeed;
      // Mostly visual: strings of 1s and 0s, a 1 as likely as the attack is complete. With the updates it looks nice
      const percentage = (this.target.dosOverload * 100) / this.target.dosCapacity;
      const dosStrings: { nums: string }[] = [];
      for (let j = 0; j < 10; j++) {
        let string = "";
        for (let i = 0; i < 20; i++) string = `${string}${prob(percentage) ? 1 : 0}`;
        dosStrings.push({ nums: string });
      }
      data.dos_strings = dosStrings;
    } else {
      data.relays = ntnet.relays.map((R) => ({ id: R.uid }));
      data.focus = this.target ? this.target.uid : null;
    }
    return data;
  }
}

registerProgram(Revelation);
registerProgram(NtnetDos);

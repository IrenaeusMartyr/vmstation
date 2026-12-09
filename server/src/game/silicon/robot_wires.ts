// wires/robot.dm: a cyborg's wiring, behind its exposed wires. Pulsing the AI wire picks a new master, the camera
// wire toggles its camera, the law sync wire forces a sync, the lockdown wire toggles the lockdown and the module wire
// twitches; cutting them disconnects the AI, stops law updates, cuts the camera (which the camera's own toggle turns
// straight back the other way), locks it down or resets its module
import type { Mob } from "../../engine/mob";
import { escapeHtml as e } from "../../engine/atom";
import { Wires, WIRE_AI, WIRE_CAMERA, WIRE_LAWSYNC, WIRE_LOCKDOWN, WIRE_RESET_MODULE } from "../wires";
import { BorgNotify, Cyborg } from "../mobs/silicon";
import { selectActiveAi } from "./upload";
import { undeploy } from "./ai_shells";

export class RobotWires extends Wires {
  override holderType = "/mob/living/silicon/robot";
  override randomize = true;

  constructor(private readonly R: Cyborg) {
    super(R, [WIRE_AI, WIRE_CAMERA, WIRE_LAWSYNC, WIRE_LOCKDOWN, WIRE_RESET_MODULE]);
    this.addDuds(2);
    this.setup();
  }

  override interactable(_user: Mob) {
    return this.R.wiresexposed;
  }

  override getStatus(): string[] {
    const R = this.R;
    return [
      `The law sync module is ${R.lawupdate ? "on" : "off"}.`,
      `The intelligence link display shows ${R.connectedAi ? e(R.connectedAi.name) : "NULL"}.`,
      `The camera light is ${R.builtInCamera && R.builtInCamera.status ? "on" : "off"}.`,
      `The lockdown indicator is ${R.lockcharge ? "on" : "off"}.`,
      `There is a star symbol above the ${this.getColorOfWire(WIRE_RESET_MODULE)} wire.`,
    ];
  }

  override onPulse(wire: string, user: Mob | null) {
    const R = this.R;
    switch (wire) {
      // Pulse to pick a new AI
      case WIRE_AI:
        if (!R.emagged) void this.pickNewAi(user);
        break;
      // Pulse to disable the camera
      case WIRE_CAMERA:
        if (R.builtInCamera && !R.builtInCamera.destroyed && !R.scrambledCodes) {
          R.builtInCamera.toggleCam(user, false);
          R.visibleMessage(`${e(R.name)}'s camera lens focuses loudly.`, "Your camera lens focuses loudly.");
        }
        break;
      // Forces a law update if possible
      case WIRE_LAWSYNC:
        if (R.lawupdate) {
          R.visibleMessage(`${e(R.name)} gently chimes.`, "LawSync protocol engaged.");
          R.lawsync();
          R.showLaws();
        }
        break;
      case WIRE_LOCKDOWN:
        R.setLockdown(!R.lockcharge);
        break;
      case WIRE_RESET_MODULE:
        if (R.hasModule()) R.visibleMessage(`${e(R.name)}'s module servos twitch.`, "Your module display flickers.");
        break;
    }
  }

  private async pickNewAi(user: Mob | null) {
    const R = this.R;
    const newAi = await selectActiveAi(user ?? R);
    R.notifyAi(BorgNotify.Disconnect);
    if (newAi && newAi !== R.connectedAi) {
      R.connectedAi = newAi;
      // If this borg is an AI shell, disconnect the controlling AI and assign it to a new AI
      if (R.shell) {
        undeploy(R);
        R.notifyAi(BorgNotify.AiShell);
      } else R.notifyAi(BorgNotify.NewBorg);
    }
  }

  override onCut(wire: string, mend: boolean, user: Mob | null) {
    const R = this.R;
    switch (wire) {
      // Cut the AI wire to reset AI control
      case WIRE_AI:
        if (!mend) {
          R.notifyAi(BorgNotify.Disconnect);
          if (R.shell) undeploy(R);
          R.connectedAi = null;
        }
        break;
      // No more law updates from its AI; mend it and it re-syncs
      case WIRE_LAWSYNC:
        if (mend) {
          if (!R.emagged) R.lawupdate = true;
        } else if (!R.deployed) R.lawupdate = false; // AI shells must always have the same laws as the AI
        break;
      case WIRE_CAMERA:
        if (R.builtInCamera && !R.builtInCamera.destroyed && !R.scrambledCodes) {
          R.builtInCamera.status = mend;
          R.builtInCamera.toggleCam(user, false);
          R.visibleMessage(`${e(R.name)}'s camera lens focuses loudly.`, "Your camera lens focuses loudly.");
        }
        break;
      // Simple lockdown
      case WIRE_LOCKDOWN:
        R.setLockdown(!mend);
        break;
      case WIRE_RESET_MODULE:
        if (R.hasModule() && !mend) R.resetModule();
        break;
    }
  }
}

Cyborg.makeWires = (R) => new RobotWires(R);

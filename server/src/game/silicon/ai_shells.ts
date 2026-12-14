// AI shells, from robot.dm make_shell/revert_shell/deploy_init/undeploy, ai.dm deploy_to_shell/disconnect_shell, the
// AI shell upgrade board and robot_parts.dm. A shell is a cyborg with no brain of its own: the AI deploys into it,
// walks around in it with its own laws and radio, and goes back to its core when it disconnects, when the shell
// dies, or when the core is hurt, EMPed or carded. Emagging a shell only resets it.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { AI, BorgNotify, Cyborg } from "../mobs/silicon";

function availableShells(ai: AI): Cyborg[] {
  return [...world.mobs].filter((m): m is Cyborg => m instanceof Cyborg && m.shell && !m.deployed && m.stat !== Stat.Dead && (!m.mainframe || m.mainframe === ai));
}

/** deploy_to_shell(): pick a shell (or use the one clicked) and move the player into it */
export function deployToShell(ai: AI, target: Cyborg | null) {
  if (ai.incapacitated()) return;
  if (ai.controlDisabled) return ai.toChat("<span class='warning'>Wireless networking module is offline.</span>");
  const possible = availableShells(ai);
  if (!possible.length) return ai.toChat("No usable AI shell beacons detected.");
  if (!target || !possible.includes(target)) {
    ai.client?.openWindow({
      id: "picker:aishell", kind: "picker", title: "Which body to control?", width: 300, height: 260,
      data: { ui: "aishell", action: "deploy", arg: "shell", options: possible.map((r) => ({ id: String(r.id), name: r.name })) },
    });
    return;
  }
  if (ai.deployedShell || !ai.mind) return;
  ai.deployedShell = target;
  target.deployInit(ai);
  ai.mind.transferTo(target);
  log(LogCategory.Game, `AI ${ai.userkey} deployed to shell ${target.name}`);
}

// undeploy(): the core gets its "Reconnect to shell" button (redeploy_action), for the shell last used
world.events.on("aiRedeployGrant", (ai: AI, r: Cyborg) => {
  ai.removeAction("deploy_last_shell");
  ai.addAction({ id: "deploy_last_shell", name: "Reconnect to shell", desc: "Reconnect to the most recently used AI shell.", icon: "icons/mob/actions/actions_AI", state: "ai_last_shell", use: () => {
    if (r.destroyed || !r.shell) ai.removeAction("deploy_last_shell");
    else deployToShell(ai, r);
  } });
});

world.events.on("aiDeployShell", (ai: AI, target: Cyborg | null) => deployToShell(ai, target));
world.events.on("aiShellUndeploy", (r: Cyborg) => r.undeploy());
world.events.on("aiShellRevert", (r: Cyborg) => r.revertShell());
// sharerDies: the shell dying sends the AI home
world.events.on("mobDeath", (m: Mob) => {
  if (m instanceof Cyborg && m.deployed) m.undeploy();
});

registerUI("aishell", (p, _a, params) => {
  const ai = p.mob;
  const r = world.get(Number(params.shell));
  if (ai instanceof AI && r instanceof Cyborg) deployToShell(ai, r);
});

/** /mob/living/silicon/robot/shell: built as a shell from the start */
export class ShellCyborg extends Cyborg {
  override type = "/mob/living/silicon/robot/shell";
  override shell = true;
}
registerType("/mob/living/silicon/robot/shell", ShellCyborg);

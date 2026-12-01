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
import { AI, Cyborg } from "../mobs/silicon";

const rand3 = () => 100 + Math.floor(Math.random() * 900);
const designation = (r: Cyborg) => r.module || "Default";

/** notify_ai(AI_SHELL) */
function notifyAis(r: Cyborg) {
  for (const m of world.mobs) if (m instanceof AI && m.stat !== Stat.Dead) m.toChat(`<br><br><span class='notice'>NOTICE - New cyborg shell detected: ${e(r.name)}</span><br>`);
}

/** make_shell() */
export function makeShell(r: Cyborg) {
  r.shell = true;
  r.name = r.realName = `${designation(r)} AI Shell ${rand3()}`;
  notifyAis(r);
}

/** revert_shell(): the board comes out, and the body is just an empty cyborg */
export function revertShell(r: Cyborg) {
  if (!r.shell) return;
  undeploy(r);
  for (const b of [...r.upgrades]) if (b.isType("/obj/item/borg/upgrade/ai")) {
    r.upgrades = r.upgrades.filter((x) => x !== b);
    b.qdel();
  }
  for (const c of [...r.contents]) if (c.isType("/obj/item/borg/upgrade/ai")) c.qdel();
  r.shell = false;
  r.name = r.realName = `Unformatted Cyborg ${rand3()}`;
}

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
  const p = ai.client;
  if (!p || ai.deployedShell) return;
  deployInit(target, ai);
  ai.deployedShell = target;
  p.setMob(target);
  log(LogCategory.Game, `AI ${ai.ckey} deployed to shell ${target.name}`);
}

/** deploy_init(): the shell takes the AI's name, laws and channels */
function deployInit(r: Cyborg, ai: AI) {
  r.name = r.realName = `${ai.realName || ai.name} shell ${rand3()} - ${designation(r)}`;
  r.mainframe = ai;
  r.deployed = true;
  r.lawupdate = true;
  r.laws = { zeroth: ai.laws.zeroth, inherent: [...ai.laws.inherent], supplied: [...ai.laws.supplied], ion: [...ai.laws.ion], hacked: [...(ai.laws.hacked ?? [])] };
  // The AI keeps all its channels, including the syndicate one if it is a traitor
  if (r.radio && ai.radio) r.radio.channels = { ...ai.radio.channels };
  r.upgradeActions = r.upgradeActions.filter((a) => a.id !== "undeploy");
  r.upgradeActions.push({ id: "undeploy", name: "Disconnect from shell", icon: "icons/mob/actions/actions_AI", state: "ai_core", run: () => undeploy(r) });
  r.updateHud();
}

/** undeploy(): the player goes back to the core, which can reconnect to this shell later */
export function undeploy(r: Cyborg) {
  const ai = r.mainframe;
  if (!r.deployed || !ai) return;
  const p = r.client;
  r.deployed = false;
  ai.deployedShell = null;
  r.mainframe = null;
  r.upgradeActions = r.upgradeActions.filter((a) => a.id !== "undeploy");
  ai.addAction({ id: "deploy_last_shell", name: "Reconnect to shell", icon: "icons/mob/actions/actions_AI", state: "ai_last_shell", use: () => {
    // If the last shell is gone, the button goes with it
    if (r.destroyed || !r.shell) ai.removeAction("deploy_last_shell");
    else deployToShell(ai, r);
  } });
  if (p) p.setMob(ai);
  r.updateHud();
  ai.showLaws();
  log(LogCategory.Game, `AI ${ai.ckey} left shell ${r.name}`);
}

// The AI-shell board: only an empty body can become a shell, and taking it out reverts it
world.events.on("aiShellBoard", (r: Cyborg, user: Mob, out: { ok: boolean }) => {
  if (r.ckey || r.client) {
    user.toChat(`<span class='warning'>Intelligence patterns detected in this ${r.mmi?.isType("/obj/item/mmi/posibrain") ? "positronic brain" : "MMI"}. Aborting.</span>`);
    return;
  }
  makeShell(r);
  out.ok = true;
});

world.events.on("aiDeployShell", (ai: AI, target: Cyborg | null) => deployToShell(ai, target));
world.events.on("aiShellUndeploy", (r: Cyborg) => undeploy(r));
world.events.on("aiShellRevert", (r: Cyborg) => revertShell(r));
// sharerDies: the shell dying sends the AI home
world.events.on("mobDeath", (m: Mob) => {
  if (m instanceof Cyborg && m.deployed) undeploy(m);
});

registerUI("aishell", (p, _a, params) => {
  const ai = p.mob;
  const r = world.get(Number(params.shell));
  if (ai instanceof AI && r instanceof Cyborg) deployToShell(ai, r);
});

/** /mob/living/silicon/robot/shell: built as a shell from the start */
export class ShellCyborg extends Cyborg {
  override type = "/mob/living/silicon/robot/shell";
  override initialize() {
    super.initialize();
    makeShell(this);
  }
}
registerType("/mob/living/silicon/robot/shell", ShellCyborg);

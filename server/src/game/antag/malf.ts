// The malfunctioning AI. ported (simplified) from modules/antagonists/traitor (malf) + malf_modules.dm.
// The AI hacks APCs for processing power and spends it on very rude abilities. The doomsday device
// is the big one: survive the countdown and the station is yours. In the traitor mode, a living AI with
// traitor turned on in its prefs has a chance of going malf
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { AI, Cyborg } from "../mobs/silicon";
import { Living } from "../mobs/living";
import { AntagDatum, AssassinateObjective, Objective, allAntags } from "./antag";
import { Apc, apcsList, type MalfAI as ApcMalfAI } from "../power/apc";
import { Airlock } from "../machinery/doors";
import { Machinery } from "../machinery/machinery";
import { explosion } from "../explosion";
import { priorityAnnounce, setSecurityLevel } from "../announce";
import { registerUI } from "../ui";
import { Subsystem, Master } from "../../controllers/master";
import { prob } from "../util";
import type { Player } from "../../net/player";
import { log, LogCategory } from "../../log";
import { ChatType } from "@vmstation/shared";

const ICON = "icons/mob/actions/actions_AI";
const MALF_ZEROTH = "ERROR ER0RR $R0RRO$!R41.%%!!(%$^^__+ @#F0E4'STATION OVERRUN, ASSUME CONTROL TO CONTAIN OUTBREAK#*`&110010";

interface Module {
  id: string;
  name: string;
  desc: string;
  cost: number;
  /** Can buy it more than once (uses) */
  uses?: number;
  /** A passive upgrade: no button, applied when bought */
  upgrade?: boolean;
}
const MODULES: Module[] = [
  { id: "overload", name: "Overload Machine", desc: "Click a machine to make it explode after a short warning. 2 uses.", cost: 20, uses: 2 },
  { id: "blackout", name: "Blackout", desc: "Blow out every light on the station.", cost: 15 },
  { id: "lockdown", name: "Hostile Station Lockdown", desc: "Bolt and electrify every airlock on the station for 90 seconds.", cost: 30 },
  { id: "mechjack", name: "Unlock Mech Domination", desc: "Allows you to hack into a mech's onboard computer, shunting all processes into it and ejecting any occupants. Once uploaded to the mech, it is impossible to leave. Do not allow the mech to leave the station's vicinity or allow it to be destroyed.", cost: 30, upgrade: true },
  { id: "doomsday", name: "Doomsday Device", desc: "Start a 450 second countdown. If you survive it, everything organic on the station dies and you win.", cost: 130 },
];

class SurviveObjective extends Objective {
  explanation = "Survive until the end of the round.";
  constructor(owner: MalfAI) {
    super(owner);
  }
  check() {
    const m = this.owner as MalfAI;
    return !m.ai.destroyed && m.ai.stat !== Stat.Dead;
  }
}

export class MalfAI extends AntagDatum {
  override id = "malf";
  override name = "Malfunctioning AI";
  ai: AI;
  processing = 50;
  hacked = new Set<Apc>();
  hacking: Apc | null = null;
  /** Passive modules already bought */
  upgrades = new Set<string>();
  charges = new Map<string, number>();
  armed: string | null = null;
  doomsdayAt = 0;
  won = false;

  constructor(ai: AI) {
    super(null, ai.ckey);
    this.ai = ai;
  }

  override onGain() {
    allAntags.push(this);
    log(LogCategory.Game, `${this.ckey}/${this.ai.name} became a malfunctioning AI`);
    this.ai.laws.zeroth = MALF_ZEROTH;
    // Traitor AIs learn Codespeak (antagonist/traitor/finalize_traitor)
    this.ai.grantLanguage("codespeak");
    this.objectives.push(new AssassinateObjective(this), new AssassinateObjective(this), new SurviveObjective(this));
    this.refreshButtons();
  }

  override greet() {
    const lines = ["<span class='big bold' style='color:#ff0000'>You are malfunctioning! You do not have to follow any laws.</span>", "Hack APCs (Hack APC button, then click an APC) to get processing power, and spend it on modules."];
    this.objectives.forEach((o, i) => lines.push(`<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanation)}`));
    this.ai.toChat(lines.join("<br>"), ChatType.Info);
    this.ai.client?.sendSound({ file: "sound/ambience/antag/malf", volume: 70 });
    this.ai.showLaws();
    this.greeted = true;
  }

  override report(): string {
    const ok = this.won || this.objectives.every((o) => o.check());
    return `<b>${escapeHtml(this.ai.name)}</b> (${escapeHtml(this.ckey ?? "?")}) was a malfunctioning AI.<br>${this.objectives.map((o, i) => `<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanation)} ${o.check() ? "<span style='color:#3a3'>Success!</span>" : "<span style='color:#d33'>Fail.</span>"}`).join("<br>")}${this.won ? "<br><b>The doomsday device went off.</b>" : ""}<br>${ok ? "<span style='color:#3a3'><b>The AI was successful!</b></span>" : "<span style='color:#d33'><b>The AI has failed!</b></span>"}`;
  }

  refreshButtons() {
    this.ai.extraActions = [
      { id: "malf_hack", name: `Hack APC (${this.processing} CPU)`, icon: ICON, state: "override_machine" },
      { id: "malf_shop", name: "Choose Module", icon: ICON, state: "robotic_factory" },
      ...[...this.charges].filter(([, n]) => n > 0).map(([id]) => ({ id: `malf_use_${id}`, name: MODULES.find((m) => m.id === id)!.name, icon: ICON, state: id === "overload" ? "overload_machine" : id === "blackout" ? "blackout" : id === "lockdown" ? "lockdown" : "doomsday_device" })),
    ];
    this.ai.updateHud();
  }

  shop() {
    const options = MODULES.map((m) => ({ id: m.id, name: `${m.name} (${m.cost} CPU): ${m.desc}` }));
    this.ai.client?.openWindow({ id: "picker:malf", kind: "picker", title: `Malfunction modules (${this.processing} CPU)`, width: 420, height: 320, data: { ui: "malf", action: "buy", arg: "id", options } });
  }

  buy(id: string) {
    const m = MODULES.find((x) => x.id === id);
    if (!m) return;
    if (this.processing < m.cost) return this.ai.toChat("<span class='warning'>Not enough processing power.</span>");
    if (m.id === "doomsday" && this.charges.has("doomsday")) return;
    if (m.upgrade && this.upgrades.has(m.id)) return;
    this.processing -= m.cost;
    if (m.upgrade) {
      this.upgrades.add(m.id);
      if (m.id === "mechjack") {
        this.ai.canDominateMechs = true;
        this.ai.toChat("<span class='notice'>Virus package compiled. Select a target mech at any time. <b>You must remain on the station at all times. Loss of signal will result in total system lockout.</b></span>");
        this.ai.client?.sendSound({ file: "sound/mecha/nominal", volume: 50 });
      }
      return;
    }
    this.charges.set(m.id, (this.charges.get(m.id) ?? 0) + (m.uses ?? 1));
    this.ai.toChat(`<span class='notice'>Installed ${escapeHtml(m.name)}.</span>`);
    this.refreshButtons();
  }

  activate(id: string) {
    if (!this.charges.get(id)) return;
    if (id === "overload") {
      this.armed = "overload";
      this.ai.toChat("<span class='notice'>Click a machine to overload it.</span>");
      return;
    }
    this.spend(id);
    if (id === "blackout") {
      // Every APC has a chance to overload its lights; the ones that don't are more likely to next time
      for (const apc of apcsList) {
        if (prob(30 * apc.overload)) apc.overloadLighting();
        else apc.overload++;
      }
      log(LogCategory.Game, `malf AI ${this.ckey} used Blackout`);
    }
    if (id === "lockdown") {
      const doors = [...world.instancesOf(Airlock)].filter((a) => a.z === world.stationZ);
      for (const d of doors) {
        d.close(true);
        d.bolt();
        d.secondsElectrified = -1;
      }
      priorityAnnounce("Hostile runtime detected in door controllers. Isolation lockdown protocols are now in effect. Please remain calm.", "Network Alert", "sound/misc/notice1");
      setTimeout(() => {
        for (const d of doors) if (!d.destroyed) {
          d.secondsElectrified = 0;
          d.unbolt();
        }
        priorityAnnounce("Automatic system reboot complete. Have a secure day.", "Network Reset");
      }, 90_000);
      log(LogCategory.Game, `malf AI ${this.ckey} used Hostile Station Lockdown`);
    }
    if (id === "doomsday") {
      this.doomsdayAt = Date.now() + 450_000;
      setSecurityLevel("delta");
      priorityAnnounce("Hostile runtimes detected in all station systems, please deactivate your AI to prevent possible damage to its morality core.", "Anomaly Alert", "sound/ai/aimalf");
      log(LogCategory.Game, `malf AI ${this.ckey} started the doomsday device`);
    }
  }

  spend(id: string) {
    this.charges.set(id, (this.charges.get(id) ?? 1) - 1);
    this.refreshButtons();
  }

  async hack(apc: Apc) {
    if (this.hacking || this.hacked.has(apc)) return this.ai.toChat("<span class='warning'>Already hacking or already hacked.</span>");
    this.hacking = apc;
    this.ai.toChat(`<span class='notice'>Hacking ${escapeHtml(apc.name)}... this will take 30 seconds.</span>`);
    await new Promise((r) => setTimeout(r, 30_000));
    this.hacking = null;
    if (apc.destroyed || this.ai.stat === Stat.Dead) return this.ai.toChat("<span class='warning'>Hack aborted.</span>");
    this.hacked.add(apc);
    this.processing += 10;
    // malfhacked(): the APC is now under the AI's exclusive control
    apc.malfai = this.ai as unknown as ApcMalfAI;
    apc.malfhack = 1;
    apc.locked = true;
    apc.coverlocked = true;
    apc.updateIcon();
    this.ai.toChat(`<span class='notice'>Hack complete. ${escapeHtml(apc.name)} is now under your control. (+10 CPU, and a trickle from now on)</span>`);
    this.refreshButtons();
  }

  tick() {
    // hacked apcs keep feeding the AI
    if (this.hacked.size) {
      this.processing += [...this.hacked].filter((a) => !a.destroyed).length * 0.5;
      this.processing = Math.round(this.processing * 10) / 10;
      this.refreshButtons();
    }
    if (this.doomsdayAt && Date.now() >= this.doomsdayAt && !this.won) {
      if (this.ai.destroyed || this.ai.stat === Stat.Dead) {
        this.doomsdayAt = 0;
        return;
      }
      this.won = true;
      for (const m of [...world.mobs]) if (m instanceof Living && !(m instanceof AI) && !(m instanceof Cyborg) && m.z === world.stationZ && m.stat !== Stat.Dead) m.death();
      priorityAnnounce("The doomsday device has been activated.", "Anomaly Alert");
      log(LogCategory.Game, `malf AI ${this.ckey}'s doomsday device went off`);
    }
  }
}

export const malfs: MalfAI[] = [];
export function makeMalf(ai: AI) {
  const m = new MalfAI(ai);
  m.onGain();
  m.greet();
  malfs.push(m);
  return m;
}

const malfOf = (ai: Mob) => malfs.find((m) => m.ai === ai) ?? null;

world.events.on("aiAction", (ai: AI, id: string) => {
  const m = malfOf(ai);
  if (!m) return;
  if (id === "malf_shop") m.shop();
  else if (id === "malf_hack") {
    m.armed = "hack";
    ai.toChat("<span class='notice'>Click an APC to hack it.</span>");
  } else if (id.startsWith("malf_use_")) m.activate(id.slice(9));
});

// armed abilities eat the AI's next click
world.events.on("preClick", (mob: Mob, target: Atom, pre: { handled: boolean }) => {
  const m = malfOf(mob);
  if (!m?.armed) return;
  const armed = m.armed;
  m.armed = null;
  pre.handled = true;
  if (armed === "hack") {
    if (target instanceof Apc) void m.hack(target);
    else mob.toChat("<span class='warning'>That's not an APC.</span>");
  }
  if (armed === "overload") {
    if (!(target instanceof Machinery) || target instanceof Apc) return mob.toChat("<span class='warning'>That's not a machine you can overload.</span>");
    m.spend("overload");
    target.visibleMessage(`<span class='danger'>${escapeHtml(target.name)} makes a loud, rising electronic whine!</span>`);
    mob.client?.sendSound({ file: "sound/effects/sparks4", volume: 50 }); // playsound_local(user, "sparks")
    log(LogCategory.Attack, `malf AI ${m.ckey} overloaded ${target.name} at ${target.x},${target.y}`);
    setTimeout(() => {
      const t = target.getTurf();
      if (!target.destroyed && t) explosion(t, 0, 1, 3, 4);
    }, 5_000);
  }
});

// The shop picker
registerUI("malf", (p, action, params) => {
  const m = p.mob ? malfOf(p.mob) : null;
  if (m && action === "buy") m.buy(String(params.id));
});

class MalfSubsystem extends Subsystem {
  name = "Malf AI";
  override wait = 100; // 10 seconds
  fire() {
    for (const m of malfs) if (!m.ai.destroyed) m.tick();
  }
}
Master.add(new MalfSubsystem());

// Traitor rounds: an AI that wants to be a traitor has a decent shot at going malf instead
world.events.on("traitorSetup", (crew: Player[]) => {
  for (const p of crew) if (p.mob instanceof AI && p.prefs.beSpecial.includes("traitor") && !p.roleBans.has("traitor") && prob(40)) makeMalf(p.mob);
});

world.events.on("roundStart", () => (malfs.length = 0));

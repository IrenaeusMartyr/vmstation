// nuclear operatives + the nuke. ported from modules/antagonists/nukeop + game/machinery/nuclearbomb.dm
// ops spawn at the syndicate base with the infiltrator shuttle, the station has the disk. you know the drill
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { Human } from "../mobs/human";
import { AntagDatum, Objective } from "./antag";
import { registerMode } from "../gamemodes/modes";
import { equipOutfit, landmarks } from "../jobs";
import { giveUplink } from "./traitor";
import { SSshuttle } from "../shuttle/emergency";
import { docks } from "../shuttle/shuttle";
import { SSticker } from "../ticker";
import { priorityAnnounce, setSecurityLevel } from "../announce";
import type { UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { rand, shuffle, pick } from "../util";
import type { Player } from "../../net/player";
import { namesFile } from "../strings";

export const nukeState = { code: "", detonated: false, onStation: false };

class NukeObjective extends Objective {
  explanation = "Destroy the station with a nuclear device.";
  check() {
    return nukeState.detonated && nukeState.onStation;
  }
}

export class NukeOp extends AntagDatum {
  override id = "nukeop";
  override name = "Nuclear Operative";
  leader = false;
  override onGain() {
    super.onGain();
    this.objectives.push(new NukeObjective(this));
  }
  override greet() {
    super.greet();
    this.body?.toChat(`<span class='notice'>The nuclear authorization code is: <b>${escapeHtml(nukeState.code)}</b>. ${this.leader ? "You are the team leader. Use your uplink (in your PDA... er, your radio... we put it on your uplink item) to buy gear for the team." : "Follow your leader."}</span>`);
  }
}

/** the nuke itself */
export class Nuke extends Machinery implements UIHost {
  override type = "/obj/machinery/nuclearbomb";
  timerSet = 90;
  timing = false;
  safety = true;
  disk: Item | null = null;
  typedCode = "";
  authorized = false;
  detonateAt = 0;
  uiKind = "nuke";
  uiSize: [number, number] = [300, 420];
  uiWorksUnpowered = true;

  override initialize() {
    super.initialize();
    this.usePower = 0;
    this.updateIcon();
  }
  override powerChange() {}
  override updateIconState() {
    this.iconState = this.timing ? "nuclearbomb_timing" : this.safety ? "nuclearbomb_base" : "nuclearbomb_exploding";
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/disk/nuclear") && !item.isType("/obj/item/disk/nuclear/fake")) {
      if (this.disk) return true;
      if (!user.transferItemTo(item, this)) return true;
      this.disk = item;
      this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
      return true;
    }
    return super.attackBy(item, user);
  }
  uiData() {
    return {
      disk: !!this.disk,
      authorized: this.authorized,
      entered: this.authorized ? "OK" : "*".repeat(this.typedCode.length),
      timing: this.timing,
      timeLeft: this.timing ? Math.max(0, Math.round((this.detonateAt - Date.now()) / 1000)) : this.timerSet,
      safety: this.safety,
      anchored: this.anchored,
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "key": {
        const k = String(params.key);
        if (k === "C") {
          this.typedCode = "";
          this.authorized = false;
        } else if (k === "E") {
          this.authorized = !!this.disk && this.typedCode === nukeState.code;
          if (!this.authorized) this.playSound("sound/machines/nuke/general_beep.ogg", 50, false);
          this.typedCode = "";
        } else if (/^\d$/.test(k) && this.typedCode.length < 5) this.typedCode += k;
        return true;
      }
      case "eject":
        if (this.disk && !this.timing) {
          const d = this.disk;
          this.disk = null;
          this.authorized = false;
          d.forceMove(this.getTurf());
          user.putInHands(d);
        }
        return true;
    }
    if (!this.authorized) return false;
    switch (action) {
      case "safety":
        this.safety = !this.safety;
        if (this.safety && this.timing) this.disarm(user);
        break;
      case "anchor":
        this.anchored = !this.anchored;
        break;
      case "timer":
        this.timerSet = Math.max(90, Math.min(3600, Number(params.value) || 90));
        break;
      case "toggle":
        if (this.timing) this.disarm(user);
        else if (!this.safety) this.arm(user);
        break;
      default:
        return false;
    }
    this.updateIcon();
    return true;
  }
  arm(user: Mob) {
    this.timing = true;
    this.detonateAt = Date.now() + this.timerSet * 1000;
    log(LogCategory.Game, `${user.ckey} ARMED the nuke at ${this.getTurf()?.area.name}`);
    setSecurityLevel("delta");
    for (const p of world.players) p.sendSound({ file: "sound/machines/alarm", volume: 70 });
    this.addTimer(() => this.tick(), 10);
  }
  disarm(user: Mob) {
    this.timing = false;
    log(LogCategory.Game, `${user.ckey} disarmed the nuke`);
    priorityAnnounce("The nuclear device has been disarmed.", "Nuclear Detonation Averted", null);
  }
  tick() {
    if (!this.timing || this.destroyed) return;
    if (Date.now() >= this.detonateAt) {
      this.detonate();
      return;
    }
    this.addTimer(() => this.tick(), 10);
  }
  detonate() {
    this.timing = false;
    nukeState.detonated = true;
    nukeState.onStation = this.z === world.stationZ;
    log(LogCategory.Game, `NUKE DETONATED at z${this.z} (station: ${nukeState.onStation})`);
    for (const p of world.players) {
      p.sendSound({ file: "sound/machines/alarm", volume: 100 });
      p.sendFx({ kind: "flash", duration: 6000 });
    }
    if (nukeState.onStation) {
      // the whole station gets the cinematic treatment: everyone on the station z dies
      for (const m of [...world.mobs]) if (m.z === world.stationZ && !(m.isType("/mob/dead"))) (m as any).gib?.();
      SSticker.endRound("The station was destroyed by a nuclear explosion.");
    } else (world as any).explosion?.(this, 20, 40, 60, 80);
  }
}

registerType("/obj/machinery/nuclearbomb", Nuke);

registerMode("nuclear", () => ({
  name: "nuclear",
  publicName: "secret",
  minPlayers: 20,
  probability: 2,
  postSetup(crew: Player[]) {
    nukeState.code = String(rand(10000, 99999));
    nukeState.detonated = false;
    // load the infiltrator at its dock
    const dock = docks.get("syndicate_away");
    if (dock && !SSshuttle.shuttles.has("syndicate")) SSshuttle.load("syndicate", "infiltrator_basic", dock);
    const n = Math.max(2, Math.min(5, Math.floor(crew.length / 10)));
    const pool = shuffle(crew.filter((p) => p.prefs.beSpecial.includes("operative") && !p.roleBans.has("operative")));
    const leaderMark = landmarks("/obj/effect/landmark/start/nukeop_leader")[0];
    const opMarks = landmarks("/obj/effect/landmark/start/nukeop");
    const opName = pick(namesFile("last"));
    pool.slice(0, n).forEach((p, i) => {
      const old = p.mob;
      const spot = (i === 0 ? leaderMark : opMarks[0] ?? leaderMark)?.getTurf();
      if (!spot) return;
      const h = world.spawn<Human>("/mob/living/carbon/human", spot);
      h.realName = h.name = i === 0 ? `${opName} Leader` : `${opName} Operative #${i}`;
      p.setMob(h);
      old?.qdel();
      equipOutfit(h, i === 0 ? "/datum/outfit/syndicate/leader" : "/datum/outfit/syndicate");
      const op = new NukeOp(h);
      op.leader = i === 0;
      op.onGain();
      const radio = h.slots.ears ?? h.getActiveHeld();
      if (radio) {
        const u = giveUplink(radio, h, i === 0 ? 40 : 15, true);
        h.toChat(`<span class='notice'>Your uplink is in your ${escapeHtml(radio.name)}: use it in hand and type the code <b>${escapeHtml(u.code)}</b> as its frequency... or just use the Uplink button.</span>`);
        h.addAction({ id: "uplink", name: "Open Uplink", icon: "icons/obj/radio", state: "radio", use: () => import("./traitor").then((m) => m.openUplink(h, radio)) });
      }
      op.greet();
    });
  },
  announce() {
    world.broadcast("<b>The current game mode is - Nuclear Emergency!</b><br><b>A Syndicate strike force is approaching the station! Protect the nuclear authentication disk!</b>");
  },
}));

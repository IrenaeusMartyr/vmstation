// Nuclear operatives + the nuke. Ported from modules/antagonists/nukeop + game/machinery/nuclearbomb.dm
// ops spawn at the syndicate base with the infiltrator shuttle, the station has the disk. You know the drill
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { Human } from "../mobs/human";
import { AntagDatum, Objective } from "./antag";
import { registerMode } from "../gamemodes/modes";
import { equipOutfit, landmarks } from "../jobs";
import { giveUplink, NUCLEAR_MODE, CLOWNOPS_MODE } from "./traitor";
import { SSshuttle } from "../shuttle/emergency";
import { docks } from "../shuttle/shuttle";
import { SSticker } from "../ticker";
import { priorityAnnounce, setSecurityLevel } from "../announce";
import type { UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { rand, shuffle, pick } from "../util";
import type { Player } from "../../net/player";
import { pollGhosts } from "../ghost_poll";
import { playCinematic } from "../cinematic";
import { explosion } from "../explosion";
import { applyPrefsToHuman } from "../preferences";
import { doSparks } from "../effects/effects";
import { namesFile } from "../strings";
import { mindOf } from "../mind";

export const nukeState = { code: "", detonated: false, onStation: false, syndicateName: "" };

class NukeObjective extends Objective {
  explanation = "Destroy the station with a nuclear device.";
  check() {
    return nukeState.detonated && nukeState.onStation;
  }
}

export class NukeOp extends AntagDatum {
  protected override greetSound = "sound/ambience/antag/ops";
  override name = "Nuclear Operative";
  leader = false;
  override onGain() {
    this.objectives.push(new NukeObjective(this));
    super.onGain();
  }
  override greet() {
    this.announceRole();
    this.body?.toChat(`<span class='notice'>The nuclear authorization code is: <b>${escapeHtml(nukeState.code)}</b>. ${this.leader ? "You are the team leader. Use your uplink (in your PDA... er, your radio... we put it on your uplink item) to buy gear for the team." : "Follow your leader."}</span>`);
  }
}

/** The nuke itself */
export class Nuke extends Machinery implements UIHost {
  override type = "/obj/machinery/nuclearbomb";
  /** blob_act(): eaten, unless it's already going off */
  override blobAct() {
    if (nukeState.detonated) return undefined;
    this.qdel();
    return undefined;
  }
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
    for (const p of world.players) p.sendSound({ file: "sound/machines/alarm", volume: 100 });
    // The station self-destruct or the syndicate's bomb: the cinematic, with the real thing in the middle of it
    const selfdestruct = this.isType("/obj/machinery/nuclearbomb/selfdestruct");
    if (nukeState.onStation) {
      void playCinematic(selfdestruct ? "selfdestruct" : "nuke_win", "world", () => {
        // KillEveryoneOnZLevel(): everyone on the station z dies
        for (const m of [...world.mobs]) if (m.z === world.stationZ && !m.isType("/mob/dead")) (m as Mob & { gib?(): void }).gib?.();
        SSticker.endRound("The station was destroyed by a nuclear explosion.");
      });
    } else {
      void playCinematic(selfdestruct ? "selfdestruct_miss" : "nuke_miss", "world", () => explosion(this, 20, 40, 60, 80));
    }
  }
}

registerType("/obj/machinery/nuclearbomb", Nuke);

// speedy_revolution: timer_set = 200, safety off, active
world.events.on("speedyRevolutionNukes", () => {
  for (const n of [...world.instancesOf(Nuke)]) {
    if (n.timing) continue;
    n.timerSet = 200;
    n.safety = false;
    n.timing = true;
    n.detonateAt = Date.now() + n.timerSet * 1000;
    n.updateIcon();
    n.tick();
  }
});

/** The nuclear mode and clown ops (gamemodes/clown_ops): the same thing with clowns and a bananium bomb */
function nuclearMode(id: string, clown: boolean) {
  registerMode(id, () => ({
  name: clown ? "clown ops" : "nuclear",
  publicName: "secret",
  minPlayers: 20,
  probability: clown ? 0 : 2,
  postSetup(crew: Player[]) {
    nukeState.code = String(rand(10000, 99999));
    nukeState.detonated = false;
    // load the infiltrator at its dock
    // pre_setup(): the clowns' bomb is made of bananium
    if (clown) for (const n of [...world.instancesOf(Nuke)]) {
      if (!n.isType("/obj/machinery/nuclearbomb/syndicate") || n.isType("/obj/machinery/nuclearbomb/syndicate/bananium")) continue;
      const t = n.getTurf();
      n.qdel();
      if (t) world.spawn("/obj/machinery/nuclearbomb/syndicate/bananium", t);
    }
    const dock = docks.get("syndicate_away");
    if (dock && !SSshuttle.shuttles.has("syndicate")) SSshuttle.load("syndicate", "infiltrator_basic", dock);
    const n = Math.max(2, Math.min(5, Math.floor(crew.length / 10)));
    const pool = shuffle(crew.filter((p) => p.prefs.beSpecial.includes("operative") && !p.roleBans.has("operative")));
    const leaderMark = landmarks("/obj/effect/landmark/start/nukeop_leader")[0];
    const opMarks = landmarks("/obj/effect/landmark/start/nukeop");
    const opName = pick(namesFile("last"));
    nukeState.syndicateName = opName;
    pool.slice(0, n).forEach((p, i) => {
      const old = p.mob;
      const spot = (i === 0 ? leaderMark : opMarks[0] ?? leaderMark)?.getTurf();
      if (!spot) return;
      const h = world.spawn<Human>("/mob/living/carbon/human", spot);
      h.realName = h.name = i === 0 ? `${opName} Leader` : `${opName} ${clown ? "Clown Operative" : "Operative"} #${i}`;
      p.setMob(h);
      old?.qdel();
      equipOutfit(h, clown ? (i === 0 ? "/datum/outfit/syndicate/clownop/leader" : "/datum/outfit/syndicate/clownop") : i === 0 ? "/datum/outfit/syndicate/leader" : "/datum/outfit/syndicate");
      // the clown mutation
      if (clown) h.traits.add(Trait.Clumsy);
      const op = new NukeOp();
      op.leader = i === 0;
      mindOf(h).addAntagDatum(op);
      const radio = h.slots.ears ?? h.getActiveHeld();
      if (radio) {
        const u = giveUplink(radio, h, i === 0 ? 40 : 15, true, clown ? CLOWNOPS_MODE : NUCLEAR_MODE);
        h.toChat(`<span class='notice'>Your uplink is in your ${escapeHtml(radio.name)}: use it in hand and type the code <b>${escapeHtml(u.code)}</b> as its frequency... or just use the Uplink button.</span>`);
        h.addAction({ id: "uplink", name: "Open Uplink", icon: "icons/obj/radio", state: "radio", use: () => import("./traitor").then((m) => m.openUplink(h, radio)) });
      }
    });
  },
  announce() {
    world.broadcast("<b>The current game mode is - Nuclear Emergency!</b><br><b>A Syndicate strike force is approaching the station! Protect the nuclear authentication disk!</b>");
  },
}));
}
nuclearMode("nuclear", false);
nuclearMode("clownops", true);

// ---- reinforcements (antag_spawner.dm): single-use teleporters, bought from the uplink, that only work at base ----
export class OperativeTeleporter extends Item {
  override type = "/obj/item/antag_spawner/nuke_ops";
  used = false;
  polling = false;
  /** Assault, Medical or Saboteur for the cyborg teleporters */
  borgToSpawn: string | null = null;
  clown = false;
  checkUsability(user: Mob) {
    if (this.used) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is out of power!</span>`), false;
    if (!(user instanceof Human) || !user.mind?.hasAntagDatum(NukeOp)) return user.toChat("<span class='danger'>AUTHENTICATION FAILURE. ACCESS DENIED.</span>"), false;
    const area = user.getTurf()?.area;
    if (!area || !(area.isType("/area/syndicate_mothership") || area.isType("/area/shuttle/syndicate"))) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is out of range! It can only be used at your base!</span>`), false;
    return true;
  }
  override async attackSelf(user: Mob) {
    if (this.polling || !this.checkUsability(user)) return;
    user.toChat(`<span class='notice'>You activate ${escapeHtml(this.name)} and wait for confirmation.</span>`);
    this.polling = true;
    const what = this.borgToSpawn ? `${this.borgToSpawn.toLowerCase()} cyborg` : this.clown ? "clown operative" : "operative";
    const candidates = await pollGhosts(`Do you want to play as a syndicate ${what}?`, 15);
    this.polling = false;
    if (this.destroyed || !this.checkUsability(user)) return;
    const p = candidates.length ? pick(candidates) : null;
    if (!p) return user.toChat("<span class='warning'>Unable to connect to Syndicate command. Please wait and try again later or use the teleporter on your uplink to get your points refunded.</span>");
    this.used = true;
    this.spawnReinforcement(p, this.getTurf()!, user);
    doSparks(4, this);
    this.qdel();
  }
  spawnReinforcement(p: Player, t: import("../../engine/turf").Turf, user: Mob) {
    const old = p.mob;
    if (this.borgToSpawn) {
      const path = this.borgToSpawn === "Medical" ? "/mob/living/silicon/robot/modules/syndicate/medical" : this.borgToSpawn === "Saboteur" ? "/mob/living/silicon/robot/modules/syndicate/saboteur" : "/mob/living/silicon/robot/modules/syndicate";
      const borg = world.spawn<Mob>(path, t);
      const brain = `${pick([...namesFile("first_male"), ...namesFile("first_female")])} ${nukeState.syndicateName || pick(namesFile("last"))}`;
      (borg as Mob & { brainName?: string }).brainName = brain;
      p.setMob(borg);
      if (old && old !== borg && old.isType("/mob/dead")) old.qdel();
      borg.toChat(`<span class='big bold' style='color:#ff0000'>You are a Syndicate Cyborg!</span><br>Help the operatives destroy the station with the nuclear device. The authorization code is <b>${escapeHtml(nukeState.code)}</b>.`);
      log(LogCategory.Game, `${user.ckey} called in ${borg.ckey} as a syndicate ${this.borgToSpawn} cyborg`);
      return;
    }
    const h = world.spawn<Human>("/mob/living/carbon/human", t);
    applyPrefsToHuman(h, p);
    if (nukeState.syndicateName) h.realName = h.name = `${nukeState.syndicateName} Operative #${rand(10, 99)}`;
    p.setMob(h);
    if (old && old !== h && old.isType("/mob/dead")) old.qdel();
    equipOutfit(h, this.clown ? "/datum/outfit/syndicate/clownop/no_crystals" : "/datum/outfit/syndicate/no_crystals");
    mindOf(h).addAntagDatum(new NukeOp());
    log(LogCategory.Game, `${user.ckey} called in ${h.ckey} as a nuclear operative reinforcement`);
  }
}
export class ClownOperativeTeleporter extends OperativeTeleporter {
  override type = "/obj/item/antag_spawner/nuke_ops/clown";
  override clown = true;
}
export class CyborgTeleporter extends OperativeTeleporter {
  override type = "/obj/item/antag_spawner/nuke_ops/borg_tele";
  override borgToSpawn: string | null = "Assault";
}
export class AssaultCyborgTeleporter extends CyborgTeleporter {
  override type = "/obj/item/antag_spawner/nuke_ops/borg_tele/assault";
}
export class MedicalCyborgTeleporter extends CyborgTeleporter {
  override type = "/obj/item/antag_spawner/nuke_ops/borg_tele/medical";
  override borgToSpawn: string | null = "Medical";
}
export class SaboteurCyborgTeleporter extends CyborgTeleporter {
  override type = "/obj/item/antag_spawner/nuke_ops/borg_tele/saboteur";
  override borgToSpawn: string | null = "Saboteur";
}
registerType("/obj/item/antag_spawner/nuke_ops", OperativeTeleporter);
registerType("/obj/item/antag_spawner/nuke_ops/clown", ClownOperativeTeleporter);
registerType("/obj/item/antag_spawner/nuke_ops/borg_tele", CyborgTeleporter);
registerType("/obj/item/antag_spawner/nuke_ops/borg_tele/assault", AssaultCyborgTeleporter);
registerType("/obj/item/antag_spawner/nuke_ops/borg_tele/medical", MedicalCyborgTeleporter);
registerType("/obj/item/antag_spawner/nuke_ops/borg_tele/saboteur", SaboteurCyborgTeleporter);

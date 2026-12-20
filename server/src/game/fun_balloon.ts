// Fun balloons (modules/admin/fun_balloon.dm): admins spawn them and pop them as a ghost. One gives the creatures
// around it to ghosts, one does that by itself on the emergency shuttle a minute before it docks, and one scatters
// everyone near it across the station. The station crash effect is here too.
import { turnAround } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Movable } from "../engine/movable";
import { registerType } from "../engine/registry";
import { world } from "../engine/world";
import { SSobj } from "../controllers/subsystems";
import { adminLookupFlw } from "./admin_links";
import { messageAdminsHtml } from "./announce";
import { rangedTarget } from "./effects/edge";
import { findSafeTurf } from "./effects/teleport";
import { pollGhostCandidates } from "./ghost_poll";
import { prompts } from "./input";
import { setUserkey } from "./mind";
import { Living } from "./mobs/living";
import { SSshuttle } from "./shuttle/emergency";
import { ShuttleMode, docks } from "./shuttle/shuttle";
import { rand } from "./util";

const livingWithin = (center: Atom, range: number) => [...world.inRange(center, range)].filter((a): a is Living => a instanceof Living);

export class FunBalloon extends Movable {
  override type = "/obj/effect/fun_balloon";
  popped = false;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  process() {
    if (!this.popped && this.check() && !this.destroyed) void this.pop();
  }

  /** Whether it's time to pop by itself */
  protected check(): boolean {
    return false;
  }
  protected effect(): void | Promise<void> {}

  private async pop() {
    this.popped = true;
    await this.effect();
    this.visibleMessage(`${e(this.name)} pops!`);
    this.getTurf()?.playSound("sound/items/party_horn.ogg", 50, true, -1);
    this.qdel();
  }

  override attackGhost(user: Mob): boolean {
    if (user.client?.isAdmin() && !this.popped) void this.confirmPop(user);
    return true;
  }
  private async confirmPop(user: Mob) {
    if ((await prompts.alert(user, `Pop ${this.name}?`, "Fun Balloon", ["Yes", "No"])) === "Yes" && !this.popped && !this.destroyed) await this.pop();
  }
}

export class SentienceFunBalloon extends FunBalloon {
  override type = "/obj/effect/fun_balloon/sentience";
  effectRange = 3;
  groupName = "a bunch of giant spiders";

  protected override async effect() {
    const nearby = livingWithin(this, this.effectRange);
    const candidates = await pollGhostCandidates(`Would you like to be ${this.groupName}?`, "pAI", { pollTime: 10000 });
    const bodies = nearby.filter((L) => !L.destroyed && L.loc);
    while (candidates.length && bodies.length) {
      const ghost = candidates.splice(rand(0, candidates.length - 1), 1)[0];
      const body = bodies.splice(rand(0, bodies.length - 1), 1)[0];
      body.toChat("Your mob has been taken over by a ghost!");
      messageAdminsHtml(`${ghost.mob ? adminLookupFlw(ghost.mob) : e(ghost.userkey)} has taken control of (${adminLookupFlw(body)})`);
      body.ghostize(false);
      setUserkey(body, ghost.userkey);
      world.spawn("/obj/effect/temp_visual/gravpush", body.getTurf());
    }
  }
}

export class ShuttleSentienceFunBalloon extends SentienceFunBalloon {
  override type = "/obj/effect/fun_balloon/sentience/emergency_shuttle";
  /** Seconds before the shuttle docks */
  triggerTime = 60;
  protected override check() {
    return !!SSshuttle.emergency && SSshuttle.mode === ShuttleMode.Call && SSshuttle.timeLeft() <= this.triggerTime;
  }
}

export class ScatterFunBalloon extends FunBalloon {
  override type = "/obj/effect/fun_balloon/scatter";
  effectRange = 5;
  protected override effect() {
    for (const M of livingWithin(this, this.effectRange)) {
      const T = findSafeTurf();
      world.spawn("/obj/effect/temp_visual/gravpush", M.getTurf());
      if (T) M.forceMove(T);
      M.toChat("<span class='notice'>Pop!</span>");
    }
  }
}

/** /obj/effect/station_crash: on the shuttle that comes in too hard, it puts the dock some way into the station */
export class StationCrash extends Movable {
  override type = "/obj/effect/station_crash";
  override initialize() {
    super.initialize();
    const home = docks.get("emergency_home");
    const T = home && rangedTarget(home, turnAround(home.dir), rand(3, 15));
    if (T) home.forceMove(T);
    this.qdel();
  }
}

registerType("/obj/effect/station_crash", StationCrash);
registerType("/obj/effect/fun_balloon", FunBalloon);
registerType("/obj/effect/fun_balloon/sentience", SentienceFunBalloon);
registerType("/obj/effect/fun_balloon/sentience/emergency_shuttle", ShuttleSentienceFunBalloon);
registerType("/obj/effect/fun_balloon/scatter", ScatterFunBalloon);

// Shuttle consoles (modules/shuttle/computer.dm): the shuttle's status, and a button for each of its destinations
// it can dock at. Admin controlled consoles with nowhere to go ask for authorisation. The escape pod's console
// (emergency.dm) only launches on red alert or when emagged, and goes to lavaland.
import { Computer } from "../machinery/computer";
import { Circuitboard, type BoardState } from "../machinery/construction";
import { typeExists } from "../../engine/typetree";
import type { Mob } from "../../engine/mob";
import { EMAGGED } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { resolvedVars } from "../../engine/typetree";
import { closeUIFor, type UIHost } from "../ui";
import { SSshuttle } from "./emergency";
import { docks, LaunchStatus, ShuttleMode, type Shuttle } from "./shuttle";
import { isCentcomLevel, isStationLevel } from "../levels";
import { Silicon } from "../mobs/silicon";
import { SpecialRole } from "../antag/roles";
import { isHeadRevolutionary } from "../antag/revolution";
import { displayTimeText } from "../util";
import { keyName } from "../investigate";
import type { Mind } from "../mind";

/** SSshuttle.moveShuttle()'s results */
const enum MoveResult {
  Success = 0,
  NoShuttle = 1,
}

/** How long after the round starts a declaration of war keeps the syndicate shuttle home */
const SYNDICATE_CHALLENGE_TIMER = 12000;

/** /obj/item/circuitboard/computer/syndicate_shuttle's state: whether war was declared, and whether the shuttle has left */
export interface SyndicateShuttleBoard {
  challenge: boolean;
  moved: boolean;
}

const SYNDICATE_SHUTTLE_BOARD = "/obj/item/circuitboard/computer/syndicate_shuttle";

/** The syndicate shuttle's board: its state carried into the console it builds and back out again */
export class SyndicateShuttleCircuitboard extends Circuitboard {
  override type = SYNDICATE_SHUTTLE_BOARD;
  board: SyndicateShuttleBoard = { challenge: false, moved: false };

  override saveState(): BoardState {
    return { ...super.saveState(), syndicateShuttle: this.board };
  }

  override loadState(s: BoardState | undefined) {
    super.loadState(s);
    if (s?.syndicateShuttle) this.board = s.syndicateShuttle;
  }
}
registerType(SYNDICATE_SHUTTLE_BOARD, SyndicateShuttleCircuitboard);

/** GLOB.syndicate_shuttle_boards: every syndicate shuttle board, loose or in its console */
export function syndicateShuttleBoards(): Set<SyndicateShuttleBoard> {
  const boards = new Set<SyndicateShuttleBoard>();
  for (const B of world.instancesOf(SyndicateShuttleCircuitboard)) boards.add(B.board);
  for (const C of world.instancesOf(SyndicateShuttleConsole)) boards.add(C.board);
  return boards;
}

export class ShuttleConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/shuttle";
  shuttleId = "";
  possibleDestinations = "";
  adminControlled = false;
  /** Can't be sent somewhere else while flying */
  noDestinationSwap = false;
  uiKind = "browse";
  uiSize: [number, number] = [300, 200];

  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.shuttleId ||= String(v.shuttleId ?? "");
    this.possibleDestinations ||= String(v.possible_destinations ?? v.possibleDestinations ?? "");
    this.adminControlled ||= !!(v.admin_controlled ?? v.adminControlled);
    this.noDestinationSwap ||= !!(v.no_destination_swap ?? v.noDestinationSwap);
  }

  shuttle(): Shuttle | null {
    return SSshuttle.getShuttle(this.shuttleId);
  }

  uiTitle() {
    return this.shuttle()?.name ?? "shuttle";
  }

  /** The docks it can be sent to: on its list, and somewhere the shuttle fits that's free */
  private destinations(M: Shuttle): string[] {
    const options = this.possibleDestinations.split(";");
    return [...docks.keys()].filter((id) => options.includes(id) && M.checkDock(id, true));
  }

  uiData() {
    const M = this.shuttle();
    let dat = `Status: ${M ? M.getStatusText() : "*Missing*"}<br><br>`;
    if (M) {
      const dests = this.destinations(M);
      for (const id of dests) dat += `<a href='#' data-act='move' data-p='${e(JSON.stringify({ move: id }))}'>Send to ${e(docks.get(id)!.name)}</a><br>`;
      if (!dests.length) {
        dat += "<B>Shuttle Locked</B><br>";
        if (this.adminControlled) dat += "Authorized personnel only<br><a href='#' data-act='request'>Request Authorization</a><br>";
      }
    }
    dat += "<a href='#' data-act='mach_close'>Close</a>";
    return { html: `<center>${dat}</center>` };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    // The browser's Close link (mach_close): Topic() on the user, not the console
    if (action === "mach_close") {
      user.unsetMachine();
      closeUIFor(user, this);
      return false;
    }
    user.setMachine(this);
    world.events.emit("touched", this, user, null);
    if (!this.allowed(user)) {
      user.toChat("<span class='danger'>Access denied.</span>");
      return false;
    }
    if (action !== "move" || typeof params.move !== "string") return false;
    const M = this.shuttle();
    // M.launch_status on a missing shuttle: the Topic runtimes and nothing happens
    if (!M) return false;
    if (M.launchStatus === LaunchStatus.EndgameLaunched) {
      user.toChat("<span class='warning'>You've already escaped. Never going back to that place again!</span>");
      return false;
    }
    if (this.noDestinationSwap) {
      if (M.mode === ShuttleMode.Recharging) return user.toChat("<span class='warning'>Shuttle engines are not ready for use.</span>"), false;
      if (M.mode !== ShuttleMode.Idle) return user.toChat("<span class='warning'>Shuttle already in transit.</span>"), false;
    }
    switch (SSshuttle.moveShuttle(this.shuttleId, params.move, true, user)) {
      case MoveResult.Success:
        this.say("Shuttle departing. Please stand away from the doors.");
        break;
      case MoveResult.NoShuttle:
        user.toChat("<span class='warning'>Invalid shuttle requested.</span>");
        break;
      default:
        user.toChat("<span class='notice'>Unable to comply.</span>");
    }
    return true;
  }

  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.reqAccess = [];
    this.objFlags |= EMAGGED;
    user?.toChat("<span class='notice'>You fried the consoles ID checking system.</span>");
    return true;
  }

  /** connect_to_shuttle(): a console still on its default shuttle takes the one it was loaded on */
  connectToShuttle(port: Shuttle, _dock: unknown, _idnum: number, override = false) {
    if (this.shuttleId === String(resolvedVars(this.type).shuttleId ?? "") || override) this.shuttleId = port.id;
  }
}

/** The nuclear operatives' shuttle: held at base after a declaration of war, and closed to silicons not of the Syndicate */
export class SyndicateShuttleConsole extends ShuttleConsole {
  override type = "/obj/machinery/computer/shuttle/syndicate";

  override initialize() {
    super.initialize();
    // A mapped console's board, made fresh
    if (!this.circuitState && this.circuit && typeExists(this.circuit)) {
      const B = world.spawn<Circuitboard>(this.circuit, null);
      this.circuitState = B.saveState();
      B.qdel();
    }
  }

  /** The circuit's challenge and moved state */
  get board(): SyndicateShuttleBoard {
    const state = this.circuitState as BoardState | null;
    if (!state?.syndicateShuttle) this.circuitState = { ...(state ?? {}), syndicateShuttle: { challenge: false, moved: false } };
    return (this.circuitState as BoardState).syndicateShuttle!;
  }

  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "move") {
      if (this.board.challenge && world.time < SYNDICATE_CHALLENGE_TIMER) {
        user.toChat(`<span class='warning'>You've issued a combat challenge to the station! You've got to give them at least ${displayTimeText(SYNDICATE_CHALLENGE_TIMER - world.time)} more to allow them to prepare.</span>`);
        return false;
      }
      this.board.moved = true;
    }
    return super.uiAct(user, action, params);
  }

  override allowed(M: Mob | null): boolean {
    if (M instanceof Silicon && !((M as Mob & { faction?: string[] }).faction ?? []).includes(SpecialRole.Syndicate)) return false;
    return super.allowed(M);
  }
}

/** The assault pod's control: it only launches from CentCom */
export class DropPodConsole extends SyndicateShuttleConsole {
  override type = "/obj/machinery/computer/shuttle/syndicate/drop_pod";

  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "move" && !isCentcomLevel(this.z)) {
      user.toChat("<span class='warning'>Pods are one way!</span>");
      return false;
    }
    return super.uiAct(user, action, params);
  }
}

/** The CentCom ferry: no emag, and no silicons unless allowed */
export class FerryConsole extends ShuttleConsole {
  override type = "/obj/machinery/computer/shuttle/ferry";
  allowSilicons = false;
  allowEmag = false;

  override emagAct(user: Mob | null) {
    if (!this.allowEmag) {
      user?.toChat(`<span class='warning'>${e(this.name)}'s security firewall is far too powerful for you to bypass.</span>`);
      return false;
    }
    return super.emagAct(user);
  }

  override attackAI(user: Mob) {
    return this.allowSilicons ? super.attackAI(user) : false;
  }

  override attackRobot(user: Mob) {
    return this.allowSilicons ? super.attackRobot(user) : false;
  }
}

/** The ferry's request console: asks the admins to bring the ferry over, once a minute */
export class FerryRequestConsole extends FerryConsole {
  override type = "/obj/machinery/computer/shuttle/ferry/request";
  private lastRequest = 0;
  /** prevents spamming admins */
  private cooldown = 600;

  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const acted = super.uiAct(user, action, params);
    if (action !== "request") return acted;
    if (this.lastRequest && this.lastRequest + this.cooldown > world.time) return acted;
    this.lastRequest = world.time;
    user.toChat("<span class='notice'>Your request has been received by CentCom.</span>");
    const follow = `(<a href='#' data-action='ui' data-ui='admin' data-act='follow' data-id='${user.id}'>FLW</a>)`;
    const move = "(<a href='#' data-action='ui' data-ui='secrets' data-act='run' data-secret='moveferry'>Move Ferry</a>)";
    for (const p of world.players) if (p.isAdmin()) p.toChat(`<b>FERRY: <font color='#3d5bc3'>${e(keyName(user))} ${follow} ${move}</b> is requesting to move the transport ferry to CentCom.</font>`);
    return true;
  }
}

/** The mining shuttle's console warns each head revolutionary once that leaving the station is a bad idea */
export class MiningShuttleConsole extends ShuttleConsole {
  override type = "/obj/machinery/computer/shuttle/mining";
  /** Shared by every mining shuttle console */
  private static readonly dumbRevHeads = new Set<Mind>();

  override attackHand(user: Mob) {
    if (isStationLevel(user.z) && user.mind && isHeadRevolutionary(user) && !MiningShuttleConsole.dumbRevHeads.has(user.mind)) {
      user.toChat("<span class='warning'>You get a feeling that leaving the station might be a REALLY dumb idea...</span>");
      MiningShuttleConsole.dumbRevHeads.add(user.mind);
      return true;
    }
    return super.attackHand(user);
  }
}

/** /obj/machinery/computer/shuttle/pod: the escape pod's console */
export class PodConsole extends ShuttleConsole {
  override type = "/obj/machinery/computer/shuttle/pod";
  override adminControlled = true;
  override possibleDestinations = "pod_asteroid";

  override updateIcon() {}

  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.objFlags |= EMAGGED;
    user?.toChat("<span class='warning'>You fry the pod's alert level checking system.</span>");
    return true;
  }

  /** The pods head for lavaland, each its own spot */
  override connectToShuttle(port: Shuttle, dock: unknown, idnum: number, override = false) {
    super.connectToShuttle(port, dock, idnum, override);
    if (this.possibleDestinations === "pod_asteroid" || override) this.possibleDestinations = `pod_lavaland${idnum}`;
  }
}

// Red alert and above unlock the escape pods
world.events.on("securityLevel", (level: string) => {
  if (level !== "red" && level !== "delta") return;
  for (const pod of world.instancesOf(PodConsole)) pod.adminControlled = false;
});

registerType("/obj/machinery/computer/shuttle", ShuttleConsole);
registerType("/obj/machinery/computer/shuttle/pod", PodConsole);
registerType("/obj/machinery/computer/shuttle/syndicate", SyndicateShuttleConsole);
registerType("/obj/machinery/computer/shuttle/syndicate/drop_pod", DropPodConsole);
registerType("/obj/machinery/computer/shuttle/ferry", FerryConsole);
registerType("/obj/machinery/computer/shuttle/ferry/request", FerryRequestConsole);
registerType("/obj/machinery/computer/shuttle/mining", MiningShuttleConsole);

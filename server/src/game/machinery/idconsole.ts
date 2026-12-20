// machinery/computer/card.dm: the identification console, the CentCom one and the heads' department management
// consoles. The confirming ID goes in one slot and the ID to change in the other; logged in with ID console access
// every job and access is open, a head gets their own regions and can demote their subordinates. The job
// management page opens and closes late-join slots on a shared cooldown and prioritises jobs in the lobby
import { dataCore, recordPlain, sortRecord } from "../datacore";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Computer } from "./computer";
import { NOPOWER, BROKEN } from "./machinery";
import { boardStateOf } from "./construction";
import { IdCard } from "../items/items";
import { ACCESS, ACCESS_NAMES, ALL_CENTCOM_JOBS, ALL_JOBS, allCentcomAccess, allStationAccess, centcomAccess, centcomAccessDesc, regionAccesses, regionAccessesName } from "../access";
import { JOBS, jobState, type Job } from "../jobs";
import { closeUIFor, openUI, type UIHost } from "../ui";
import { Silicon } from "../mobs/silicon";
import { rejectBadName } from "../mobs/naming";
import { rejectBadText } from "../util";
import { prompts } from "../input";
import { getAccount } from "../economy";
import { settings } from "../../config";

const e = escapeHtml;
/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;

/** can_open_job() and can_close_job()'s answers */
const enum JobSlot {
  Allowed = 1,
  Cooldown = -2,
  /** Trying to reduce the number of slots below that of current holders of that job, or trying to open more slots than allowed */
  MaxPositions = -1,
  Denied = 0,
}

/** The console's pages: the ID modification page is any mode but these */
const enum CardMode {
  Manifest = 1,
  JobManagement = 2,
}

/**
 * GLOB.time_last_changed_position: keeps track of the time for the ID console. Having it as a global variable prevents
 * people from dismantling/reassembling it to increase the slots of many jobs.
 */
let timeLastChangedPosition = 0;
/** Jobs you cannot open new positions for */
export const BLACKLISTED = new Set(["AI", "Assistant", "Cyborg", "Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"]);
/** The scaling factor of max total positions in relation to the total amount of people on board the station in %: limit of 6 @ 20 players */
const MAX_RELATIVE_POSITIONS = 30;

/** The seven regions of get_region_accesses(), named */
export function regions(): { name: string; access: number[] }[] {
  return [1, 2, 3, 4, 5, 6, 7].map((i) => ({ name: regionAccessesName(i), access: regionAccesses(i) }));
}
export const allRegionAccess = () => allStationAccess();
/** The heads' own regions: [access name, head title, region] */
export const HEAD_REGIONS: [string, string, number][] = [
  ["hos", "Head of Security", 2],
  ["cmo", "Chief Medical Officer", 3],
  ["rd", "Research Director", 4],
  ["ce", "Chief Engineer", 5],
];

/** GLOB.player_list.len */
export const playerCount = () => [...world.players].filter((p) => p.connected && p.mob).length;

/** "[mins]:[seconds]" of the cooldown left, round()ed as the original does */
function cooldownText(changePositionCooldown: number): string {
  const timeToWait = Math.round(changePositionCooldown - (world.time / 1000 - timeLastChangedPosition));
  const mins = Math.floor(timeToWait / 60);
  const seconds = timeToWait - 60 * mins;
  return `Cooldown ongoing: ${mins}:${seconds < 10 ? `0${seconds}` : `${seconds}`}`;
}

export class IdConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/card";
  uiKind = "browse";
  uiSize: [number, number] = [900, 620];
  insertedScanId: IdCard | null = null;
  insertedModifyId: IdCard | null = null;
  /** 0 logged out, 1 a head (their regions), 2 every access */
  authenticated = 0;
  mode = 0;
  printing = false;
  /** Which department this computer has access to. 0=all departments */
  targetDept = 0;
  regionAccess: number[] | null = null;
  headSubordinates: string[] | null = null;
  /**
   * Cooldown for closing positions in seconds. If set to -1: No cooldown... probably a bad idea. If set to 0: Not able
   * to close "original" positions. You can only close positions that you have opened before
   */
  /** Seconds */
  changePositionCooldown = 30;
  /** This is used to keep track of opened positions for jobs to allow instant closing */
  openedPositions = new Map<string, number>();

  override initialize() {
    super.initialize();
    this.changePositionCooldown = settings.game.idConsoleJobslotDelay;
  }
  uiTitle() {
    return this.name;
  }
  /** get_jobs() */
  getJobs(): readonly string[] {
    return this.isCentcom() ? ALL_CENTCOM_JOBS : ALL_JOBS;
  }
  private isCentcom() {
    return this.isType("/obj/machinery/computer/card/centcom");
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I instanceof IdCard) {
      if (!this.insertedScanId) {
        this.idInsertScan(user);
        return true;
      }
      if (!this.insertedModifyId) {
        this.idInsertModify(user);
        return true;
      }
      user.toChat("<span class='warning'>There's already an ID card in the console!</span>");
      return true;
    }
    return super.attackBy(I, user, params);
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  override attackAI(user: Mob) {
    return this.attackHand(user);
  }
  /** AltClick(): out comes the ID being modified, and the console logs out */
  override altClick(user: Mob) {
    if (!(user as Mob & { canUseTopic?(A: Atom, beClose?: boolean): boolean }).canUseTopic?.(this, !(user instanceof Silicon)) || !this.isOperational()) return;
    if (this.insertedModifyId) {
      this.idEjectModify(user);
      this.authenticated = 0;
    }
  }
  override destroy() {
    this.insertedScanId?.qdel();
    this.insertedScanId = null;
    this.insertedModifyId?.qdel();
    this.insertedModifyId = null;
    super.destroy();
  }
  /** handle_atom_del(): a card gone by other means leaves its slot */
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (thing === this.insertedScanId) this.insertedScanId = null;
    if (thing === this.insertedModifyId) this.insertedModifyId = null;
  }
  onDeconstruction() {
    const t = this.getTurf();
    this.insertedScanId?.forceMove(t);
    this.insertedScanId = null;
    this.insertedModifyId?.forceMove(t);
    this.insertedModifyId = null;
  }

  // ---- the ID slots (machinery/_machinery.dm) ----
  /** id_insert_scan() */
  idInsertScan(user: Mob) {
    const I = user.getActiveHeld();
    if (!(I instanceof IdCard)) return;
    if (this.insertedScanId) return user.toChat("<span class='warning'>There's already an ID card in the console!</span>");
    if (!user.transferItemTo(I, this)) return;
    this.insertedScanId = I;
    user.visibleMessage(`<span class='notice'>${e(user.name)} inserts an ID card into the console.</span>`, "<span class='notice'>You insert the ID card into the console.</span>");
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
  }
  /** id_eject_scan() */
  idEjectScan(user: Mob) {
    const I = this.insertedScanId;
    if (!I) return user.toChat("<span class='warning'>There's no ID card in the console!</span>");
    I.forceMove(this.getTurf());
    if (!(user instanceof Silicon) && this.adjacent(user)) user.putInHands(I);
    this.insertedScanId = null;
    user.visibleMessage(`<span class='notice'>${e(user.name)} gets an ID card from the console.</span>`, "<span class='notice'>You get the ID card from the console.</span>");
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
  }
  /** id_eject_modify(): the general record takes the card's assignment */
  idEjectModify(user: Mob) {
    const I = this.insertedModifyId;
    if (!I) return;
    dataCore.manifestModify(I.registeredName ?? "", I.assignment ?? "");
    I.updateLabel();
    I.forceMove(this.getTurf());
    if (!(user instanceof Silicon) && this.adjacent(user)) user.putInHands(I);
    user.visibleMessage(`<span class='notice'>${e(user.name)} gets an ID card from the console.</span>`, "<span class='notice'>You get the ID card from the console.</span>");
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    // A departure: the login and what it may change stay, so cards can be swapped without logging in again (the
    // original clears the head's regions here, leaving a head logged in to nothing)
    this.insertedModifyId = null;
  }
  /** id_insert_modify() */
  idInsertModify(user: Mob) {
    const I = user.getActiveHeld();
    if (!(I instanceof IdCard)) return;
    if (this.insertedModifyId) return user.toChat("<span class='warning'>There's already an ID card in the console!</span>");
    if (!user.transferItemTo(I, this)) return;
    this.insertedModifyId = I;
    user.visibleMessage(`<span class='notice'>${e(user.name)} inserts an ID card into the console.</span>`, "<span class='notice'>You insert the ID card into the console.</span>");
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
  }

  // ---- job slots ----
  /** job_blacklisted(): can't open a new position for it */
  jobBlacklisted(jobtitle: string) {
    return BLACKLISTED.has(jobtitle);
  }
  /** can_open_job() */
  canOpenJob(job: Job | null | undefined): JobSlot {
    if (!job) return JobSlot.Denied;
    if (this.jobBlacklisted(job.title)) return JobSlot.Denied;
    if (!(job.totalPositions <= playerCount() * (MAX_RELATIVE_POSITIONS / 100))) return JobSlot.MaxPositions;
    const delta = world.time / 1000 - timeLastChangedPosition;
    if (this.changePositionCooldown < delta || (this.openedPositions.get(job.title) ?? 0) < 0) return JobSlot.Allowed;
    return JobSlot.Cooldown;
  }
  /** can_close_job() */
  canCloseJob(job: Job | null | undefined): JobSlot {
    if (!job) return JobSlot.Denied;
    if (this.jobBlacklisted(job.title)) return JobSlot.Denied;
    if (!(job.totalPositions > job.currentPositions)) return JobSlot.MaxPositions;
    const delta = world.time / 1000 - timeLastChangedPosition;
    if (this.changePositionCooldown < delta || (this.openedPositions.get(job.title) ?? 0) > 0) return JobSlot.Allowed;
    return JobSlot.Cooldown;
  }
  /** Confirmed with an ID that changes IDs, on a console for every department */
  private canManageJobs() {
    return !!this.insertedScanId && this.insertedScanId.access.includes(ACCESS.change_ids) && !this.targetDept;
  }

  // ---- the page ----
  uiInteracted() {
    this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
  }
  uiData(_user: Mob) {
    const a = (choice: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${choice}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
    let dat = "";
    if (this.mode === CardMode.Manifest) {
      // accessing crew manifest
      dat += "<tt><b>Crew Manifest:</b><br>Please use security record computer to modify entries.<br><br>";
      for (const t of sortRecord(dataCore.general, "name")) dat += `${t.fields.name} - ${t.fields.rank}<br>`;
      dat += `${a("print", "Print")}<br><br>${a("mode", "Access ID modification console.", { mode_target: 0 })}<br></tt>`;
    } else if (this.mode === CardMode.JobManagement) {
      // JOB MANAGEMENT
      dat += `${a("return", "Return")}
		 || Confirm Identity:
		${a("inserted_scan_id", this.insertedScanId ? e(this.insertedScanId.name) : "--------")}
		<table><tr><td style='width:25%'><b>Job</b></td><td style='width:25%'><b>Slots</b></td>
		<td style='width:25%'><b>Open job</b></td><td style='width:25%'><b>Close job</b><td style='width:25%'><b>Prioritize</b></td></td></tr>`;
      const ID = this.canManageJobs();
      for (const job of JOBS.values()) {
        dat += "<tr>";
        if (BLACKLISTED.has(job.title)) continue;
        dat += `<td>${job.title}</td>
				<td>${job.currentPositions}/${job.totalPositions}</td>
				<td>`;
        switch (this.canOpenJob(job)) {
          case JobSlot.Allowed:
            dat += ID ? `${a("make_job_available", "Open Position", { job: job.title })}<br>` : "Open Position";
            break;
          case JobSlot.Cooldown:
            dat += cooldownText(this.changePositionCooldown);
            break;
          default:
            dat += "Denied";
        }
        dat += "</td><td>";
        switch (this.canCloseJob(job)) {
          case JobSlot.Allowed:
            dat += ID ? a("make_job_unavailable", "Close Position", { job: job.title }) : "Close Position";
            break;
          case JobSlot.Cooldown:
            dat += cooldownText(this.changePositionCooldown);
            break;
          default:
            dat += "Denied";
        }
        dat += "</td><td>";
        if (job.totalPositions === 0) dat += "Denied";
        else if (ID) {
          if (jobState.prioritizedJobs.has(job)) dat += a("prioritize_job", "Deprioritize", { job: job.title });
          else if (jobState.prioritizedJobs.size < 5) dat += a("prioritize_job", "Prioritize", { job: job.title });
          else dat += "Denied";
        } else dat += "Prioritize";
        dat += "</td></tr>";
      }
      dat += "</table>";
    } else {
      let header = "";
      const scanName = this.insertedScanId ? e(this.insertedScanId.name) : "--------";
      const targetName = this.insertedModifyId ? e(this.insertedModifyId.name) : "--------";
      const targetOwner = this.insertedModifyId?.registeredName ? e(this.insertedModifyId.registeredName) : "--------";
      const targetRank = this.insertedModifyId?.assignment ? e(this.insertedModifyId.assignment) : "Unassigned";
      if (!this.authenticated) {
        header += `<br><i>Please insert the cards into the slots</i><br>
				Target: ${a("inserted_modify_id", targetName)}<br>
				Confirm Identity: ${a("inserted_scan_id", scanName)}<br>`;
      } else {
        header += `<div align='center'><br>
				${a("inserted_modify_id", this.insertedModifyId ? `Remove ${targetName}` : `Target: ${targetName}`)} ||
				${a("inserted_scan_id", `Remove ${scanName}`)}<br>
				${a("mode", "Access Crew Manifest", { mode_target: 1 })}<br>
				${a("logout", "Log Out")}</div>`;
      }
      header += "<hr>";
      let body: string;
      if (this.authenticated && this.insertedModifyId) {
        const M = this.insertedModifyId;
        let carddesc = "";
        let jobs = "";
        if (this.authenticated === 2) {
          // make sure there isn't a line break in the middle of a job
          const jobsAll = ["Unassigned", ...this.getJobs(), "Custom"].map((job) => `${a("assign", job.replace(/ /g, "&nbsp;"), { assign_target: job })} `).join("");
          carddesc += `<form name='cardcomp' data-act='reg'>
					<b>registered name:</b> <input type='text' id='namefield' name='reg' value='${targetOwner}' style='width:250px; background-color:white;' data-changed-bg='#FFDDDD'>
					<input type='submit' value='Rename'>
					</form>
					<b>Assignment:</b> `;
          // showAll() and hideAll(): the assignment opens out into every job, and folds back
          const hidden = `<a href='#' data-swap='alljobsslot'>${targetRank}</a>`;
          const shown = `<a href='#' data-swap='alljobsslot'>hide</a><br>${jobsAll}`;
          jobs += `<span id='alljobsslot' data-alt='${e(shown)}'>${hidden}</span>`;
        } else {
          carddesc += `<b>registered_name:</b> ${targetOwner}</span>`;
          jobs += `<b>Assignment:</b> ${targetRank} (${a("demote", "Demote")})</span>`;
        }
        let accesses = "";
        const link = (A: number, desc: string) =>
          M.access.includes(A) ? `${a("access", `<font color="red">${desc.replace(/ /g, "&nbsp")}</font>`, { access_target: A, allowed: 0 })} ` : `${a("access", desc.replace(/ /g, "&nbsp"), { access_target: A, allowed: 1 })} `;
        if (this.isCentcom()) {
          accesses += "<h5>Central Command:</h5>";
          for (const A of allCentcomAccess()) accesses += link(A, centcomAccessDesc(A));
        } else {
          accesses += `<div align='center'><b>Access</b></div>
					<table style='width:100%'>
					<tr>`;
          for (let i = 1; i <= 7; i++) {
            if (this.authenticated === 1 && !this.regionAccess?.includes(i)) continue;
            accesses += `<td style='width:14%'><b>${regionAccessesName(i)}:</b></td>`;
          }
          accesses += "</tr><tr>";
          for (let i = 1; i <= 7; i++) {
            if (this.authenticated === 1 && !this.regionAccess?.includes(i)) continue;
            accesses += "<td style='width:14%' valign='top'>";
            for (const A of regionAccesses(i)) {
              accesses += link(A, ACCESS_NAMES[A] ?? "");
              accesses += "<br>";
            }
            accesses += "</td>";
          }
          accesses += "</tr></table>";
        }
        body = `${carddesc}<br>${jobs}<br><br>${accesses}`;
      } else {
        // Logged in without a card to modify: the slot is above, and there is nothing to log in to
        body = this.authenticated
          ? `<i>Please insert the card to modify</i><br><hr>
				${a("mode", "Access Crew Manifest", { mode_target: 1 })}`
          : `${a("auth", "{Log in}")} <br><hr>
				${a("mode", "Access Crew Manifest", { mode_target: 1 })}`;
        if (!this.targetDept) body += `<br><hr>${a("mode", "Job Management", { mode_target: 2 })}`;
      }
      dat = `<tt>${header}${body}<hr><br></tt>`;
    }
    return { html: dat };
  }

  // ---- Topic() ----
  async uiAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    if (!(user as Mob & { canUseTopic?(A: Atom, beClose?: boolean): boolean }).canUseTopic?.(this, !(user instanceof Silicon)) || !this.isOperational()) {
      user.unsetMachine();
      closeUIFor(user, this);
      return false;
    }
    user.setMachine(this);
    const M = this.insertedModifyId;
    switch (action) {
      case "inserted_modify_id":
        if (this.insertedModifyId) this.idEjectModify(user);
        else this.idInsertModify(user);
        break;
      case "inserted_scan_id":
        if (this.insertedScanId) this.idEjectScan(user);
        else this.idInsertScan(user);
        break;
      case "auth":
        // A departure: your own ID is enough to log in, where the original also wants a card to modify or another page
        if (!this.authenticated && (this.insertedScanId || (user instanceof Silicon && (this.insertedModifyId || this.mode)))) {
          if (this.checkAccessList(this.insertedScanId?.access ?? [])) {
            const access = this.insertedScanId!.access;
            this.regionAccess = [];
            this.headSubordinates = [];
            if (access.includes(ACCESS.change_ids)) {
              if (this.targetDept) {
                this.headSubordinates = [...ALL_JOBS];
                if (!this.regionAccess.includes(this.targetDept)) this.regionAccess.push(this.targetDept);
                this.authenticated = 1;
              } else this.authenticated = 2;
              this.playSound("sound/machines/terminal_on.ogg", 50, false);
            } else {
              const add = (...regions: number[]) => {
                for (const r of regions) if (!this.regionAccess!.includes(r)) this.regionAccess!.push(r);
              };
              if (access.includes(ACCESS.hop) && (this.targetDept === 1 || !this.targetDept)) {
                add(1, 6);
                this.getSubordinates("Head of Personnel");
              }
              for (const [acc, head, region] of HEAD_REGIONS) {
                if (access.includes(ACCESS[acc]) && (this.targetDept === region || !this.targetDept)) {
                  add(region);
                  this.getSubordinates(head);
                }
              }
              // An empty list is still a list
              this.authenticated = 1;
            }
          }
        } else if (!this.authenticated && user instanceof Silicon && !this.insertedModifyId) {
          user.toChat("<span class='warning'>You can't modify an ID without an ID inserted to modify! Once one is in the modify slot on the computer, you can log in.</span>");
        }
        break;
      case "logout":
        this.regionAccess = null;
        this.headSubordinates = null;
        this.authenticated = 0;
        this.playSound("sound/machines/terminal_off.ogg", 50, false);
        break;
      case "access":
        if (params.allowed !== undefined && this.authenticated && M) {
          const accessType = Number(params.access_target);
          const accessAllowed = Number(params.allowed);
          if ((this.isCentcom() ? allCentcomAccess() : allStationAccess()).includes(accessType)) {
            M.access = M.access.filter((x) => x !== accessType);
            if (accessAllowed === 1) M.access.push(accessType);
            this.playSound("terminal_type", 50, false);
          }
        }
        break;
      case "assign":
        if (this.authenticated === 2) {
          let t1 = String(params.assign_target ?? "");
          if (t1 === "Custom") {
            const newJob = rejectBadText(await prompts.text(user, "Assignment", "Enter a custom job assignment.", 1024, M ? (M.assignment ?? "") : "Unassigned"), MAX_NAME_LEN);
            if (newJob) t1 = newJob;
          } else if (t1 === "Unassigned") {
            if (!M) return true;
            const all = allStationAccess();
            M.access = M.access.filter((x) => !all.includes(x));
          } else {
            const jobdatum = [...JOBS.values()].find((J) => userkey(J.title) === userkey(t1));
            if (!jobdatum) {
              user.toChat("<span class='error'>No log exists for this job.</span>");
              return true;
            }
            if (!M) return true;
            const account = M.account ? getAccount(M.account) : null;
            // this is a terrible idea and people will grief but sure whatever
            if (account) account.job = jobdatum.title;
            M.access = this.isCentcom() ? (centcomAccess(t1) ?? []) : jobdatum.getAccess();
          }
          if (this.insertedModifyId) {
            this.insertedModifyId.assignment = t1;
            this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
          }
        }
        break;
      case "demote":
        if (!M) return true;
        // `assignment in head_subordinates || assignment == "Assistant"`: in binds last, so the Assistant check is the list
        if (this.headSubordinates ? this.headSubordinates.includes(M.assignment ?? "") : false) {
          M.assignment = "Unassigned";
          this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
        } else user.toChat("<span class='error'>You are not authorized to demote this position.</span>");
        break;
      case "reg":
        if (this.authenticated && M && (this.inRange(user) || user instanceof Silicon) && this.loc === this.getTurf()) {
          const newName = rejectBadName(String(params.reg ?? ""));
          if (newName) {
            M.registeredName = newName;
            this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
          } else {
            user.toChat("<span class='error'>Invalid name entered.</span>");
            return true;
          }
        }
        break;
      case "mode":
        this.mode = Number(params.mode_target) || 0;
        break;
      case "return":
        // DISPLAY MAIN MENU
        this.mode = 3;
        this.playSound("terminal_type", 25, false);
        break;
      case "make_job_available":
        // MAKE ANOTHER JOB POSITION AVAILABLE FOR LATE JOINERS
        if (this.canManageJobs()) {
          const editJobTarget = String(params.job ?? "");
          const j = JOBS.get(editJobTarget);
          if (!j || this.canOpenJob(j) !== JobSlot.Allowed) return true;
          const opened = this.openedPositions.get(editJobTarget) ?? 0;
          if (opened >= 0) timeLastChangedPosition = world.time / 1000;
          j.totalPositions++;
          this.openedPositions.set(editJobTarget, opened + 1);
          this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
        }
        break;
      case "make_job_unavailable":
        // MAKE JOB POSITION UNAVAILABLE FOR LATE JOINERS
        if (this.canManageJobs()) {
          const editJobTarget = String(params.job ?? "");
          const j = JOBS.get(editJobTarget);
          if (!j || this.canCloseJob(j) !== JobSlot.Allowed) return true;
          // Allow instant closing without cooldown if a position has been opened before
          const opened = this.openedPositions.get(editJobTarget) ?? 0;
          if (opened <= 0) timeLastChangedPosition = world.time / 1000;
          j.totalPositions--;
          this.openedPositions.set(editJobTarget, opened - 1);
          this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
        }
        break;
      case "prioritize_job":
        // TOGGLE WHETHER JOB APPEARS AS PRIORITIZED IN THE LOBBY
        if (this.canManageJobs()) {
          const j = JOBS.get(String(params.job ?? ""));
          if (!j) return true;
          let priority = true;
          if (jobState.prioritizedJobs.has(j)) {
            jobState.prioritizedJobs.delete(j);
            priority = false;
          } else if (j.totalPositions <= j.currentPositions) {
            user.toChat(`<span class='notice'>${j.title} has had all positions filled. Open up more slots before prioritizing it.</span>`);
            return true;
          } else jobState.prioritizedJobs.add(j);
          user.toChat(`<span class='notice'>${j.title} has been successfully ${priority ? "prioritized" : "unprioritized"}. Potential employees will notice your request.</span>`);
          this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
        }
        break;
      case "print":
        if (!this.printing) {
          this.printing = true;
          await new Promise<void>((resolve) => this.addTimer(resolve, 5000));
          const P = world.spawn<Item & { info: string }>("/obj/item/paper", this.loc as Atom);
          let t1 = "**Crew Manifest:**\n";
          for (const t of sortRecord(dataCore.general, "name")) t1 += `${recordPlain(t.fields.name)} - ${recordPlain(t.fields.rank)}\n`;
          P.info = t1;
          P.name = "paper- 'Crew Manifest'";
          this.printing = false;
          this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
        }
        break;
      default:
        return false;
    }
    this.insertedModifyId?.updateLabel();
    return true;
  }

  /** get_subordinates() */
  getSubordinates(rank: string) {
    for (const job of JOBS.values()) if (job.departmentHead.includes(rank)) this.headSubordinates!.push(job.title);
  }
  /** in_range(src, usr) */
  private inRange(user: Mob) {
    const t = user.getTurf();
    const here = this.getTurf();
    return !!t && !!here && t.z === here.z && Math.max(Math.abs(t.x - here.x), Math.abs(t.y - here.y)) <= 1;
  }
}

/** userkey(): lowercase letters, numbers and @ */
const userkey = (t: string) => t.toLowerCase().replace(/[^a-z0-9@]/g, "");

/** /obj/machinery/computer/card/minor: its department from the board, which remembers it */
class MinorIdConsole extends IdConsole {
  override type = "/obj/machinery/computer/card/minor";

  override initialize() {
    super.initialize();
    const board = boardStateOf(this);
    if (board) {
      if (this.targetDept) board.targetDept = this.targetDept;
      else this.targetDept = board.targetDept;
    }
    const deptList = ["general", "security", "medical", "science", "engineering"];
    this.name = `${deptList[this.targetDept - 1]} department console`;
  }
}

registerType("/obj/machinery/computer/card", IdConsole);
registerType("/obj/machinery/computer/card/minor", MinorIdConsole);

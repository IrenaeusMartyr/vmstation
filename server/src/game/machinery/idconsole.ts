// The identification console (and the heads' department management consoles). Stick your ID in the top slot to
// log in, the victim's ID in the bottom slot, then hand out access like candy. Also job slot management and
// printing the manifest. Ported from machinery/computer/card.dm. HoP, this is your whole job
import { dataCore, sortRecord } from "../datacore";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { define } from "../../engine/typetree";
import { Computer } from "./computer";
import { IdCard } from "../items/items";
import { ACCESS, ACCESS_NAMES } from "../access";
import { JOBS, jobList, type Job } from "../jobs";
import { SSticker } from "../ticker";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";

/** Original get_region_accesses(1..7) */
const REGION_DEFS: [string, string[]][] = [
  ["General", ["kitchen", "bar", "hydroponics", "janitor", "chapel_office", "crematorium", "library", "theatre", "lawyer"]],
  ["Security", ["sec_doors", "weapons", "security", "brig", "armory", "forensics_lockers", "court", "mech_security", "hos"]],
  ["Medbay", ["medical", "genetics", "cloning", "morgue", "chemistry", "virology", "surgery", "mech_medical", "cmo"]],
  ["Research", ["research", "tox", "tox_storage", "genetics", "robotics", "xenobiology", "mech_science", "minisat", "rd", "network"]],
  ["Engineering", ["construction", "maint_tunnels", "engine", "engine_equip", "external_airlocks", "tech_storage", "atmospherics", "mech_engine", "tcomsat", "minisat", "ce"]],
  ["Supply", ["mailsorting", "mining", "mining_station", "mech_mining", "mineral_storeroom", "cargo", "qm", "vault"]],
  ["Command", ["heads", "rc_announce", "keycard_auth", "change_ids", "ai_upload", "teleporter", "eva", "gateway", "all_personal_lockers", "hop", "captain", "vault"]],
];
let regionCache: { name: string; access: number[] }[] | null = null;
export function regions() {
  return (regionCache ??= REGION_DEFS.map(([name, list]) => ({
    name,
    access: list.map((n) => define<number>(`ACCESS_${n.toUpperCase()}`)).filter((n): n is number => typeof n === "number"),
  })));
}
export const allRegionAccess = () => [...new Set(regions().flatMap((r) => r.access))];

/** Original blacklist: jobs you can't open extra slots for */
export const BLACKLISTED = new Set(["AI", "Assistant", "Cyborg", "Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"]);
export const HEAD_REGIONS: [string, string, number][] = [
  // [access name, head title, region index (1-based like the original)]
  ["hos", "Head of Security", 2], ["cmo", "Chief Medical Officer", 3], ["rd", "Research Director", 4], ["ce", "Chief Engineer", 5],
];

export class IdConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/card";
  scanId: IdCard | null = null;
  modifyId: IdCard | null = null;
  /** 0 = logged out, 1 = department head (limited), 2 = full (change_ids) */
  authenticated = 0;
  regionAccess = new Set<number>();
  subordinates = new Set<string>();
  /** 0 = all departments, 2..5 = the heads' minor consoles */
  targetDept = 0;
  /** Extra slots we opened, which can be closed again instantly */
  openedPositions = new Map<string, number>();
  lastSlotChange = 0;
  uiKind = "idconsole";
  uiSize: [number, number] = [640, 600];

  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/computer/card/minor")) this.name = `${["general", "general", "security", "medical", "science", "engineering"][this.targetDept] ?? "general"} department console`;
  }
  override attackBy(item: Item, user: Mob) {
    const id = item instanceof IdCard ? item : null;
    if (id) {
      if (!this.scanId) this.scanId = id;
      else if (!this.modifyId) this.modifyId = id;
      else return user.toChat("<span class='warning'>Both slots are full!</span>"), true;
      user.transferItemTo(id, this);
      this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
      openUI(user, this);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  /** exited covers someone yanking a card out by other means */
  override exited(thing: import("../../engine/movable").Movable, newLoc: import("../../engine/atom").Atom | null) {
    super.exited(thing, newLoc);
    if (thing === this.scanId) this.logout();
    if (thing === this.scanId) this.scanId = null;
    if (thing === this.modifyId) this.modifyId = null;
  }
  eject(slot: "scan" | "modify", user: Mob) {
    const card = slot === "scan" ? this.scanId : this.modifyId;
    if (!card) {
      // Empty slot: put the ID in your hand in
      const held = user.getActiveHeld();
      if (held instanceof IdCard) this.attackBy(held, user);
      return;
    }
    // id_eject_modify(): the general record takes the card's assignment
    if (slot === "modify") dataCore.manifestModify(card.registeredName ?? "", card.assignment ?? "");
    card.updateLabel();
    card.forceMove(this.getTurf());
    user.putInHand(card, user.activeHand);
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
  }
  logout() {
    this.authenticated = 0;
    this.regionAccess.clear();
    this.subordinates.clear();
  }
  login(user: Mob) {
    if (this.authenticated) return;
    const silicon = user.isType("/mob/living/silicon");
    const access = silicon ? allRegionAccess() : this.scanId?.access ?? null;
    if (!access) return;
    if (!silicon && !this.checkAccessList(access)) return user.toChat("<span class='warning'>Access denied.</span>");
    this.regionAccess.clear();
    this.subordinates.clear();
    if (silicon || access.includes(ACCESS.change_ids)) {
      if (this.targetDept) {
        this.regionAccess.add(this.targetDept);
        for (const j of jobList()) this.subordinates.add(j.title);
        this.authenticated = 1;
      } else this.authenticated = 2;
      this.playSound("sound/machines/terminal_on.ogg", 50, false);
      return;
    }
    if (access.includes(ACCESS.hop) && (this.targetDept === 1 || !this.targetDept)) {
      this.regionAccess.add(1).add(6);
      this.addSubordinates("Head of Personnel");
    }
    for (const [acc, head, region] of HEAD_REGIONS) {
      if (access.includes(ACCESS[acc]) && (this.targetDept === region || !this.targetDept)) {
        this.regionAccess.add(region);
        this.addSubordinates(head);
      }
    }
    if (this.regionAccess.size) {
      this.authenticated = 1;
      this.playSound("sound/machines/terminal_on.ogg", 50, false);
    } else user.toChat("<span class='warning'>Access denied.</span>");
  }
  addSubordinates(head: string) {
    for (const j of jobList()) if (j.departmentHead.includes(head)) this.subordinates.add(j.title);
  }
  /** The accesses this login can touch */
  editable(): Set<number> {
    if (this.authenticated === 2) return new Set(allRegionAccess());
    const s = new Set<number>();
    for (const r of this.regionAccess) for (const a of regions()[r - 1]?.access ?? []) s.add(a);
    return s;
  }

  // ---- job slots ----
  canOpen(j: Job): "ok" | "cooldown" | "max" | "denied" {
    if (BLACKLISTED.has(j.title) || j.totalPositions < 0) return "denied";
    const crew = [...world.players].filter((p) => p.mob && !p.inLobby).length;
    if (j.totalPositions > crew * 0.3) return "max"; // Original max_relative_positions: 30% of the crew
    if (Date.now() - this.lastSlotChange < 30_000) return "cooldown";
    return "ok";
  }
  canClose(j: Job): "ok" | "cooldown" | "denied" {
    if (BLACKLISTED.has(j.title) || j.totalPositions <= j.currentPositions) return "denied";
    if ((this.openedPositions.get(j.title) ?? 0) > 0) return "ok";
    if (Date.now() - this.lastSlotChange < 30_000) return "cooldown";
    return "ok";
  }

  uiData(user: Mob) {
    const editable = this.editable();
    const m = this.modifyId;
    return {
      scan: this.scanId ? this.scanId.name : null,
      modify: m ? { name: m.name, owner: m.registeredName ?? "", rank: m.assignment ?? "Unassigned", access: m.access } : null,
      authenticated: this.authenticated,
      silicon: user.isType("/mob/living/silicon"),
      minor: this.targetDept !== 0,
      jobs: ["Unassigned", ...jobList().filter((j) => !j.silicon).map((j) => j.title), "Custom"],
      regions: regions().map((r, i) => ({ name: r.name, editable: this.authenticated === 2 || this.regionAccess.has(i + 1), access: r.access.map((a) => ({ id: a, name: ACCESS_NAMES[a] ?? `Access ${a}`, on: !!m?.access.includes(a), canEdit: editable.has(a) })) })),
      canDemote: !!m && (this.subordinates.has(m.assignment ?? "") || m.assignment === "Assistant"),
      slots: this.authenticated === 2 ? jobList().filter((j) => !j.silicon && !BLACKLISTED.has(j.title)).map((j) => ({ title: j.title, current: j.currentPositions, total: j.totalPositions, open: this.canOpen(j), close: this.canClose(j) })) : [],
      manifest: sortRecord(dataCore.general, "name").map((t) => ({ name: String(t.fields.name ?? ""), job: String(t.fields.rank ?? "") })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const m = this.modifyId;
    switch (action) {
      case "ejectScan":
        this.eject("scan", user);
        return true;
      case "ejectModify":
        this.eject("modify", user);
        return true;
      case "login":
        this.login(user);
        return true;
      case "logout":
        this.logout();
        this.playSound("sound/machines/terminal_off.ogg", 50, false);
        return true;
      case "access": {
        if (!this.authenticated || !m) return false;
        const a = Number(params.access);
        if (!this.editable().has(a)) return false;
        m.access = m.access.filter((x) => x !== a);
        if (params.on) m.access.push(a);
        return true;
      }
      case "region": {
        if (!this.authenticated || !m) return false;
        const r = regions()[Number(params.region)];
        if (!r) return false;
        const ed = this.editable();
        const grant = !!params.on;
        for (const a of r.access) if (ed.has(a)) {
          m.access = m.access.filter((x) => x !== a);
          if (grant) m.access.push(a);
        }
        return true;
      }
      case "assign": {
        if (this.authenticated !== 2 || !m) return false;
        let title = String(params.job ?? "");
        if (title === "Custom") {
          title = String(params.custom ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
          if (!title) return false;
        } else if (title === "Unassigned") {
          const all = new Set(allRegionAccess());
          m.access = m.access.filter((a) => !all.has(a));
        } else {
          const job = JOBS.get(title);
          if (!job) return void user.toChat("<span class='warning'>No log exists for this job.</span>");
          m.access = [...(job.access.length ? job.access : job.minimalAccess)];
        }
        m.assignment = title;
        m.updateLabel();
        log(LogCategory.Game, `${user.ckey} assigned ${m.registeredName}'s ID to ${title}`);
        this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
        return true;
      }
      case "demote":
        if (!m || !this.authenticated) return false;
        if (!(this.subordinates.has(m.assignment ?? "") || m.assignment === "Assistant")) return void user.toChat("<span class='warning'>You are not authorized to demote this position.</span>");
        m.assignment = "Unassigned";
        m.updateLabel();
        log(LogCategory.Game, `${user.ckey} demoted ${m.registeredName}`);
        this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
        return true;
      case "rename": {
        if (!this.authenticated || !m) return false;
        const n = String(params.name ?? "").replace(/[^A-Za-z0-9 .'\-]/g, "").trim().slice(0, 42);
        if (!n) return void user.toChat("<span class='warning'>Invalid name entered.</span>");
        m.registeredName = n;
        m.updateLabel();
        return true;
      }
      case "openSlot":
      case "closeSlot": {
        if (this.authenticated !== 2) return false;
        const j = JOBS.get(String(params.job));
        if (!j) return false;
        if (action === "openSlot") {
          if (this.canOpen(j) !== "ok") return false;
          j.totalPositions++;
          this.openedPositions.set(j.title, (this.openedPositions.get(j.title) ?? 0) + 1);
        } else {
          if (this.canClose(j) !== "ok") return false;
          j.totalPositions--;
          const o = this.openedPositions.get(j.title) ?? 0;
          if (o <= 0) this.lastSlotChange = Date.now();
          this.openedPositions.set(j.title, o - 1);
        }
        if (action === "openSlot") this.lastSlotChange = Date.now();
        log(LogCategory.Game, `${user.ckey} ${action === "openSlot" ? "opened" : "closed"} a ${j.title} slot`);
        return true;
      }
      case "print": {
        const p = world.spawn<Item & { info: string; name: string }>("/obj/item/paper", this.getTurf());
        p.name = "paper- 'Crew Manifest'";
        p.info = "**Crew Manifest:**\n\n" + sortRecord(dataCore.general, "name").map((t) => `${t.fields.name} - ${t.fields.rank}`).join("  \n");
        this.playSound("sound/items/poster_being_created.ogg", 50, true);
        return true;
      }
    }
    return false;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.scanId) l.push(`<span class='notice'>There's ${escapeHtml(this.scanId.name)} in the authorization slot.</span>`);
    if (this.modifyId) l.push(`<span class='notice'>There's ${escapeHtml(this.modifyId.name)} in the target slot.</span>`);
    return l;
  }
}

registerType("/obj/machinery/computer/card", IdConsole);

// Station consoles: the crew monitor, and the security, medical and warrant consoles over the data core. Ported
// from game/machinery/computer/{crew,security,medical,warrant}.dm. The records consoles are the original's browse
// pages: a login by ID card (silicons and admin ghosts by name), the record list sorted by a column, the record
// screen with its field prompts, comments, crimes and citations, printing, and the EMP that scrambles the records
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, subtypesOf } from "../../engine/typetree";
import { Computer } from "./computer";
import { BROKEN, NOPOWER } from "./machinery";
import { Human } from "../mobs/human";
import { Clothing, IdCard } from "../items/items";
import type { UIHost } from "../ui";
import { canUseUI, updateUIs } from "../ui";
import { Stat, inRange } from "../../engine/mob";
import { Holochip } from "./slots";
import { stationTime, pick, prob, rand } from "../util";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { dataCore, DataRecord, CriminalStatus, findRecord, sortRecord, recordComments, type RecordFields } from "../datacore";
import { prompts } from "../input";
import { link } from "../computers/programs";
import { MAX_MESSAGE_LEN } from "../speech";
import { Photo, type Picture } from "../items/camera";
import type { Paper } from "../items/paperwork";
import type { Silicon } from "../mobs/silicon";
import { Observer } from "../mobs/observer";
import { Medbot } from "../mobs/bots/medbot";
import { Disease } from "../disease/disease";
import { printWantedPoster } from "../objects/posters";
import { namesFile } from "../strings";
import { lizardName } from "../antag/codewords";
import { randomName } from "../mobs/human";
import { randomBloodType } from "../mobs/names";
import { roundstartRaces } from "../mobs/species";
import { AGE_MIN, AGE_MAX } from "../preferences";
import { ALL_JOBS } from "../jobs";

const e = escapeHtml;

/** Hooked up by the messaging server: an automated PDA message ("Security Citation") */
export const recordHooks: { notify: ((source: Atom, name: string, job: string, owner: string, text: string) => void) | null } = { notify: null };

/** stripped_input() and stripped_multiline_input(): HTML-encoded, cut to one short of the length and trimmed */
const strippedInput = (text: string | null, maxLength = MAX_MESSAGE_LEN) => e(text ?? "").slice(0, maxLength - 1).trim();

const isAdminGhost = (m: Mob) => m instanceof Observer && m.adminGhost;
const isSilicon = (m: Mob): m is Silicon => m.isType("/mob/living/silicon");

/** get_idcard(TRUE): the card in hand first, then the worn one */
function idCardOf(user: Mob): IdCard | null {
  if (user instanceof Human) return user.getIdCard();
  for (const i of [user.getActiveHeld(), user.getInactiveHeld()]) {
    const id = (i as (Item & { getId?(): IdCard | null }) | null)?.getId?.();
    if (id) return id;
  }
  return null;
}

/** A comment's header: "Made by <name> (<rank>) on <station time> <MMM DD>, <year + 540>" */
function commentStamp(authenticated: string | number | null, rank: string | null) {
  const now = new Date();
  const day = `${now.toLocaleString("en-US", { month: "short" })} ${String(now.getDate()).padStart(2, "0")}`;
  return `Made by ${authenticated} (${rank}) on ${stationTime(world.time)} ${day}, ${now.getFullYear() + 540}`;
}

/** The next free comment slot */
function addComment(R: DataRecord, text: string) {
  let counter = 1;
  while (R.fields[`com_${counter}`]) counter++;
  R.fields[`com_${counter}`] = text;
}

/** The criminal status colours of the record list and the warrant console */
const CRIMINAL_BACKGROUND: Record<string, string> = {
  [CriminalStatus.Arrest]: "background-color:#990000;",
  [CriminalStatus.Incarcerated]: "background-color:#CD6500;",
  [CriminalStatus.Paroled]: "background-color:#CD6500;",
  [CriminalStatus.Discharged]: "background-color:#006699;",
  [CriminalStatus.None]: "background-color:#4F7529;",
};

/** A crime table's rows, with an extra cell per crime */
function crimeTable(list: RecordFields["mi_crim"], extraHeader: string, extra: (c: NonNullable<RecordFields["mi_crim"]>[number]) => string) {
  let dat = `<table style="text-align:center;" border="1" cellspacing="0" width="100%"><tr><th>Crime</th><th>Details</th><th>Author</th><th>Time Added</th>${extraHeader}</tr>`;
  for (const c of list ?? []) dat += `<tr><td>${c.crimeName}</td><td>${c.crimeDetails}</td><td>${c.author}</td><td>${c.time}</td>${extra(c)}</tr>`;
  return `${dat}</table>`;
}

/** The photo field of a general record, if it is a photo */
const photoOf = (R: DataRecord | null, field: "photo_front" | "photo_side") => {
  const P = R?.fields[field];
  return P instanceof Photo ? P : null;
};

/** The holochip in either hand pays towards the citation (the consoles' "Pay") */
function payWithHolochip(source: Computer, user: Mob, R: DataRecord | null, cDataId: number) {
  for (const p of R?.fields.citation ?? []) {
    if (p.dataId !== cDataId) continue;
    const C = [user.getActiveHeld(), user.getInactiveHeld()].find((i): i is Holochip => i instanceof Holochip);
    if (!C) {
      user.toChat("<span class='warning'>Fines can only be paid with holochips</span>");
      continue;
    }
    const pay = C.credits;
    if (!pay) {
      user.toChat(`<span class='warning'>${e(C.name)} doesn't seem to be worth anything!</span>`);
      continue;
    }
    const diff = p.fine - p.paid;
    dataCore.payCitation(R!.fields.id, cDataId, pay);
    user.toChat(`<span class='notice'>You have paid ${pay} credit${pay === 1 ? "" : "s"} towards your fine</span>`);
    if (pay >= diff) {
      investigateLog(source, `Citation Paid off: <strong>${p.crimeName}</strong> Fine: ${p.fine} | Paid off by ${keyName(user)}`, InvestigateSubject.Records);
      user.toChat("<span class='notice'>The fine has been paid in full</span>");
    }
    C.qdel();
    source.playSound("terminal_type", 25, false);
  }
}

/** Printing a record: a paper on the console's turf three seconds after the printer starts */
function printPaper(source: Computer, info: string, name: string) {
  const P = world.spawn<Paper>("/obj/item/paper", source.loc);
  P.info = info;
  P.name = name;
  P.updateIcon();
}

/** A record console's shared state and its login (the "Log In" of both consoles) */
abstract class RecordsConsole extends Computer {
  uiKind = "browse";
  uiSize: [number, number] = [600, 400];
  /** The name logged in (the medical console takes silicons and admin ghosts as 1) */
  authenticated: string | number | null = null;
  rank: string | null = null;
  screen: number | null = null;
  /** The general record, and the security or medical one */
  active1: DataRecord | null = null;
  active2: DataRecord | null = null;
  temp: string | null = null;
  printing = false;
  sortBy = "name";
  order = 1;

  /** The list behind active2 */
  protected abstract get records(): DataRecord[];

  /** Topic()'s reach: in it, beside it on a turf, a silicon or an admin ghost */
  protected inReach(user: Mob) {
    return user.contents.includes(this) || (inRange(this, user, 1) && this.loc === this.getTurf()) || isSilicon(user) || isAdminGhost(user);
  }

  /** Topic()'s start: a record gone from its list is let go */
  protected dropLostRecords() {
    if (this.active1 && !dataCore.general.includes(this.active1)) this.active1 = null;
    if (this.active2 && !this.records.includes(this.active2)) this.active2 = null;
  }

  protected sorting(sort: string) {
    // Reverse the order if clicked twice
    if (this.sortBy === sort) this.order = this.order === 1 ? -1 : 1;
    else {
      this.sortBy = sort;
      this.order = 1;
    }
  }

  protected logIn(user: Mob, siliconName: string | number, adminName: string | number) {
    const I = idCardOf(user);
    if (isSilicon(user)) {
      this.active1 = this.active2 = null;
      this.authenticated = siliconName;
      this.rank = "AI";
      this.screen = 1;
    } else if (isAdminGhost(user)) {
      this.active1 = this.active2 = null;
      this.authenticated = adminName;
      this.rank = "Central Command";
      this.screen = 1;
    } else if (I && this.checkAccessList(I.access ?? [])) {
      this.active1 = this.active2 = null;
      this.authenticated = I.registeredName;
      this.rank = I.assignment;
      this.screen = 1;
    } else user.toChat(`<span class='danger'>Unauthorized ${this instanceof MedicalRecordsConsole ? "access" : "Access"}.</span>`);
    this.playSound("sound/machines/terminal_on.ogg", 50, false);
  }

  protected logOut() {
    this.authenticated = null;
    this.screen = null;
    this.active1 = this.active2 = null;
    this.playSound("sound/machines/terminal_off.ogg", 50, false);
  }

  /** The general record's photos for the page */
  protected photos() {
    const pictures: Record<string, Picture> = {};
    for (const field of ["photo_front", "photo_side"] as const) {
      const P = photoOf(this.active1, field);
      if (P?.picture) pictures[field] = P.picture;
    }
    return pictures;
  }

  /** A printout of the general record */
  protected generalPrintout() {
    if (!this.active1 || !dataCore.general.includes(this.active1)) return "<B>General Record Lost!</B><BR>";
    const G = this.active1.fields;
    return `Name: ${G.name} ID: ${G.id}<BR>\nGender: ${G.gender}<BR>\nAge: ${G.age}<BR>\nSpecies: ${G.species}<BR>\nFingerprint: ${G.fingerprint}<BR>\nPhysical Status: ${G.p_stat}<BR>\nMental Status: ${G.m_stat}<BR>`;
  }

  /** The comment log, one per line */
  protected commentsPrintout() {
    return recordComments(this.active2!).map((c) => `${c}<BR>`).join("");
  }

  /** Physical and mental status go haywire, names and ages change, and now and then a record is lost */
  protected scramble(severity: number, choices: number, roll: (R: DataRecord, which: number) => void) {
    if (this.stat & (BROKEN | NOPOWER)) return;
    for (const R of [...this.records]) {
      if (prob(10 / severity)) roll(R, rand(1, choices));
      else if (prob(1)) dataCore.deleteRecord(R);
    }
  }
}

enum SecurityChoice {
  Sorting = "Sorting",
  ClearScreen = "Clear Screen",
  Return = "Return",
  LogOut = "Log Out",
  LogIn = "Log In",
  RecordMaintenance = "Record Maintenance",
  BrowseRecord = "Browse Record",
  Pay = "Pay",
  PrintRecord = "Print Record",
  PrintPoster = "Print Poster",
  PrintMissing = "Print Missing",
  DeleteAllRecords = "Delete All Records",
  PurgeAllRecords = "Purge All Records",
  AddEntry = "Add Entry",
  DeleteRecordAll = "Delete Record (ALL)",
  DeleteRecordSecurity = "Delete Record (Security)",
  DeleteEntry = "Delete Entry",
  NewRecordSecurity = "New Record (Security)",
  NewRecordGeneral = "New Record (General)",
  EditField = "Edit Field",
  /** The citation's delete link, spelt with two spaces: it falls through to "not working" */
  EditFieldMisspelt = "Edit  Field",
  ChangeRank = "Change Rank",
  ChangeCriminalStatus = "Change Criminal Status",
  DeleteRecordSecurityExecute = "Delete Record (Security) Execute",
  DeleteRecordAllExecute = "Delete Record (ALL) Execute",
}

/** The criminal status menu's choices */
const CRIMINAL_CHOICES: Record<string, CriminalStatus> = {
  none: CriminalStatus.None,
  arrest: CriminalStatus.Arrest,
  incarcerated: CriminalStatus.Incarcerated,
  paroled: CriminalStatus.Paroled,
  released: CriminalStatus.Discharged,
};

/** The ranks that may hand out ranks */
const RANK_CHANGERS = ["Head of Personnel", "Captain", "AI", "Central Command"];

/** /obj/machinery/computer/secure_data */
export class SecurityRecordsConsole extends RecordsConsole implements UIHost {
  override type = "/obj/machinery/computer/secure_data";
  maxFine = 1000;

  protected get records() {
    return dataCore.security;
  }

  uiTitle() {
    return "Security Records Console";
  }

  uiData() {
    const act = (choice: SecurityChoice, label: string, params: Record<string, unknown> = {}) => link(choice, label, params);
    const field = (f: string, label: string, choice = SecurityChoice.EditField, params: Record<string, unknown> = {}) => act(choice, label, { field: f, ...params });
    if (this.temp) return { html: `<TT>${this.temp}</TT><BR><BR>${act(SecurityChoice.ClearScreen, "Clear Screen")}` };
    let dat = "";
    if (!this.authenticated) return { html: act(SecurityChoice.LogIn, "{Log In}") };
    const pictures = this.screen === 3 ? this.photos() : {};
    switch (this.screen) {
      case 1: {
        dat += `<p style='text-align:center;'>${act(SecurityChoice.NewRecordGeneral, "New Record")}<BR></p>`;
        dat += "<table style=\"text-align:center;\" cellspacing=\"0\" width=\"100%\"><tr><th>Records:</th></tr></table>";
        dat += "<table style=\"text-align:center;\" border=\"1\" cellspacing=\"0\" width=\"100%\"><tr>";
        dat += `<th>${act(SecurityChoice.Sorting, "Name", { sort: "name" })}</th><th>${act(SecurityChoice.Sorting, "ID", { sort: "id" })}</th><th>${act(SecurityChoice.Sorting, "Rank", { sort: "rank" })}</th><th>${act(SecurityChoice.Sorting, "Fingerprints", { sort: "fingerprint" })}</th><th>Criminal Status</th></tr>`;
        for (const R of sortRecord(dataCore.general, this.sortBy, this.order)) {
          let crimstat = "";
          for (const E of dataCore.security) if (E.fields.name === R.fields.name && E.fields.id === R.fields.id) crimstat = E.fields.criminal ?? "";
          const background = CRIMINAL_BACKGROUND[crimstat] ?? "";
          if (crimstat === "") crimstat = "No Record.";
          dat += `<tr style='${background}'><td>${act(SecurityChoice.BrowseRecord, String(R.fields.name), { d_rec: R.fields.id })}</td>`;
          dat += `<td>${R.fields.id}</td><td>${R.fields.rank}</td><td>${R.fields.fingerprint}</td><td>${crimstat}</td></tr>`;
        }
        dat += "</table><hr width='75%' />";
        dat += `${act(SecurityChoice.RecordMaintenance, "Record Maintenance")}<br><br>${act(SecurityChoice.LogOut, "{Log Out}")}`;
        break;
      }
      case 2:
        dat += `<B>Records Maintenance</B><HR><BR>${act(SecurityChoice.DeleteAllRecords, "Delete All Records")}<BR><BR>${act(SecurityChoice.Return, "Back")}`;
        break;
      case 3: {
        dat += "<font size='4'><b>Security Record</b></font><br>";
        const G = this.active1 && dataCore.general.includes(this.active1) ? this.active1.fields : null;
        if (G) {
          dat += "<table><tr><td><table>";
          dat += `<tr><td>Name:</td><td>${field("name", `&nbsp;${G.name}&nbsp;`)}</td></tr>`;
          dat += `<tr><td>ID:</td><td>${field("id", `&nbsp;${G.id}&nbsp;`)}</td></tr>`;
          dat += `<tr><td>Gender:</td><td>${field("gender", `&nbsp;${G.gender}&nbsp;`)}</td></tr>`;
          dat += `<tr><td>Age:</td><td>${field("age", `&nbsp;${G.age}&nbsp;`)}</td></tr>`;
          dat += `<tr><td>Species:</td><td>${field("species", `&nbsp;${G.species}&nbsp;`)}</td></tr>`;
          dat += `<tr><td>Rank:</td><td>${field("rank", `&nbsp;${G.rank}&nbsp;`)}</td></tr>`;
          dat += `<tr><td>Fingerprint:</td><td>${field("fingerprint", `&nbsp;${G.fingerprint}&nbsp;`)}</td></tr>`;
          dat += `<tr><td>Physical Status:</td><td>&nbsp;${G.p_stat}&nbsp;</td></tr>`;
          dat += `<tr><td>Mental Status:</td><td>&nbsp;${G.m_stat}&nbsp;</td></tr>`;
          dat += "</table></td><td><table>";
          for (const side of ["front", "side"]) {
            dat += `<td align = center>${field(`show_photo_${side}`, `<canvas data-picture='photo_${side}' width='80' style='border:4px solid'></canvas>`)}<br>`;
            dat += `${field(`print_photo_${side}`, "Print photo")}<br>${field(`upd_photo_${side}`, `Update ${side} photo`)}</td>`;
          }
          dat += "</table></td></tr></table></td></tr></table>";
        } else dat += "<br>General Record Lost!<br>";
        const S = this.active2 && dataCore.security.includes(this.active2) ? this.active2.fields : null;
        if (S) {
          dat += "<font size='4'><b>Security Data</b></font>";
          dat += `<br>Criminal Status: ${field("criminal", String(S.criminal))}`;
          dat += `<br><br>Citations: ${field("citation_add", "Add New")}`;
          dat += "<table style=\"text-align:center;\" border=\"1\" cellspacing=\"0\" width=\"100%\"><tr><th>Crime</th><th>Fine</th><th>Author</th><th>Time Added</th><th>Amount Due</th><th>Del</th></tr>";
          for (const c of S.citation ?? []) {
            const owed = c.fine - c.paid;
            dat += `<tr><td>${c.crimeName}</td><td>$${c.fine}</td><td>${c.author}</td><td>${c.time}</td>`;
            dat += owed > 0 ? `<td>$${owed} ${field("citation_pay", "[Pay]", SecurityChoice.Pay, { cdataid: c.dataId })}</td></td>` : "<td>All Paid Off</td>";
            dat += `<td>${field("citation_delete", "[X]", SecurityChoice.EditFieldMisspelt, { cdataid: c.dataId })}</td></tr>`;
          }
          dat += "</table>";
          dat += `<br><br>Minor Crimes: ${field("mi_crim_add", "Add New")}`;
          dat += crimeTable(S.mi_crim, "<th>Del</th>", (c) => `<td>${field("mi_crim_delete", "[X]", SecurityChoice.EditField, { cdataid: c.dataId })}</td>`);
          dat += `<br>Major Crimes: ${field("ma_crim_add", "Add New")}`;
          dat += crimeTable(S.ma_crim, "<th>Del</th>", (c) => `<td>${field("ma_crim_delete", "[X]", SecurityChoice.EditField, { cdataid: c.dataId })}</td>`);
          dat += `<br>\nImportant Notes:<br>\n\t${field("notes", `&nbsp;${S.notes}&nbsp;`)}`;
          dat += "<br><br><font size='4'><b>Comments/Log</b></font><br>";
          recordComments(this.active2!).forEach((c, i) => {
            dat += `${c}<BR>`;
            if (c !== "<B>Deleted</B>") dat += `${act(SecurityChoice.DeleteEntry, "Delete Entry", { del_c: i + 1 })}<BR><BR>`;
          });
          dat += `${act(SecurityChoice.AddEntry, "Add Entry")}<br><br>${act(SecurityChoice.DeleteRecordSecurity, "Delete Record (Security Only)")}<br>`;
        } else dat += `Security Record Lost!<br>${act(SecurityChoice.NewRecordSecurity, "New Security Record")}<br><br>`;
        dat += `${act(SecurityChoice.DeleteRecordAll, "Delete Record (ALL)")}<br>${act(SecurityChoice.PrintRecord, "Print Record")}<BR>${act(SecurityChoice.PrintPoster, "Print Wanted Poster")}<BR>${act(SecurityChoice.PrintMissing, "Print Missing Persons Poster")}<BR>${act(SecurityChoice.Return, "Back")}<BR><BR>`;
        dat += act(SecurityChoice.LogOut, "{Log Out}");
        break;
      }
    }
    return { html: dat, pictures };
  }

  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
    if (this.z > 6) {
      user.toChat("<span class='boldannounce'>Unable to establish a connection</span>: You're too far away from the station!");
      return true;
    }
    return super.attackHand(user);
  }

  /** canUseSecurityRecordsConsole(): still logged in, still in reach, something typed and the same records open */
  private canUse(user: Mob, message: string | null, record1: DataRecord | null = null, record2: DataRecord | null = null) {
    if (!this.authenticated || !canUseUI(user, this)) return false;
    if (!(message ?? "").trim()) return false;
    return (!record1 || record1 === this.active1) && (!record2 || record2 === this.active2);
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    this.dropLostRecords();
    if (!this.inReach(user)) return false;
    const done = () => {
      updateUIs(this);
      return true;
    };
    switch (action as SecurityChoice) {
      case SecurityChoice.Sorting:
        this.sorting(String(params.sort));
        break;
      case SecurityChoice.ClearScreen:
        this.temp = null;
        break;
      case SecurityChoice.Return:
        this.screen = 1;
        this.active1 = this.active2 = null;
        break;
      case SecurityChoice.LogOut:
        this.logOut();
        break;
      case SecurityChoice.LogIn:
        this.logIn(user, user.name, user.client?.adminSignature ?? "");
        break;
      case SecurityChoice.RecordMaintenance:
        this.screen = 2;
        this.active1 = this.active2 = null;
        break;
      case SecurityChoice.BrowseRecord: {
        const R = findRecord("id", String(params.d_rec), dataCore.general);
        if (!R) this.temp = "Record Not Found!";
        else {
          this.active1 = this.active2 = R;
          for (const E of dataCore.security) if (E.fields.name === R.fields.name || E.fields.id === R.fields.id) this.active2 = E;
          this.screen = 3;
        }
        break;
      }
      case SecurityChoice.Pay:
        payWithHolochip(this, user, this.active2, Number(params.cdataid));
        break;
      case SecurityChoice.PrintRecord:
        if (!this.printing) await this.printRecord();
        break;
      case SecurityChoice.PrintPoster:
      case SecurityChoice.PrintMissing:
        if (!this.printing) await this.printPoster(user, action === SecurityChoice.PrintMissing);
        break;
      case SecurityChoice.DeleteAllRecords:
        this.temp = `Are you sure you wish to delete all Security records?<br>${link(SecurityChoice.PurgeAllRecords, "Yes")}<br>${link(SecurityChoice.ClearScreen, "No")}`;
        break;
      case SecurityChoice.PurgeAllRecords:
        investigateLog(this, `${keyName(user)} has purged all the security records.`, InvestigateSubject.Records);
        for (const R of [...dataCore.security]) dataCore.deleteRecord(R);
        this.temp = "All Security records deleted.";
        break;
      case SecurityChoice.AddEntry: {
        if (!this.active2) return false;
        const a2 = this.active2;
        const t1 = strippedInput(await prompts.text(user, "Secure. records", "Add Comment:", MAX_MESSAGE_LEN));
        if (!this.canUse(user, t1, null, a2)) return false;
        addComment(a2, `${commentStamp(this.authenticated, this.rank)}<BR>${t1}`);
        break;
      }
      case SecurityChoice.DeleteRecordAll:
        if (this.active1) this.temp = `<h5>Are you sure you wish to delete the record (ALL)?</h5>${link(SecurityChoice.DeleteRecordAllExecute, "Yes")}<br>${link(SecurityChoice.ClearScreen, "No")}`;
        break;
      case SecurityChoice.DeleteRecordSecurity:
        if (this.active2) this.temp = `<h5>Are you sure you wish to delete the record (Security Portion Only)?</h5>${link(SecurityChoice.DeleteRecordSecurityExecute, "Yes")}<br>${link(SecurityChoice.ClearScreen, "No")}`;
        break;
      case SecurityChoice.DeleteEntry: {
        const key = `com_${Number(params.del_c)}` as const;
        if (this.active2?.fields[key]) this.active2.fields[key] = "<B>Deleted</B>";
        break;
      }
      case SecurityChoice.NewRecordSecurity:
        if (this.active1 && !this.active2) {
          this.active2 = this.newSecurityRecord(this.active1);
          this.screen = 3;
        }
        break;
      case SecurityChoice.NewRecordGeneral:
        this.newRecords();
        break;
      case SecurityChoice.EditField:
        if ((await this.editField(user, String(params.field), params)) === false) return false;
        break;
      default:
        // To properly clear as per clear screen
        this.temp = null;
        this.temporaryMenu(user, action, params);
    }
    return done();
  }

  /** The security half of a new record */
  private newSecurityRecord(G: DataRecord) {
    const R = new DataRecord();
    R.fields = { name: G.fields.name, id: G.fields.id, criminal: CriminalStatus.None, mi_crim: [], ma_crim: [], notes: "No notes." };
    R.name = `Security Record #${R.fields.id}`;
    dataCore.security.push(R);
    return R;
  }

  /** "New Record (General)": a blank general, security and medical record under a random id */
  private newRecords() {
    const G = new DataRecord();
    G.fields = {
      name: "New Record",
      id: rand(1, 16777215).toString(16).padStart(6, "0"),
      rank: "Unassigned",
      gender: "Male",
      age: "Unknown",
      species: "Human",
      photo_front: null,
      photo_side: null,
      fingerprint: "?????",
      p_stat: "Active",
      m_stat: "Stable",
    };
    dataCore.general.push(G);
    this.active1 = G;
    this.active2 = this.newSecurityRecord(G);
    const M = new DataRecord();
    M.fields = {
      id: G.fields.id,
      name: G.fields.name,
      blood_type: "?",
      b_dna: "?????",
      mi_dis: "None",
      mi_dis_d: "No minor disabilities have been declared.",
      ma_dis: "None",
      ma_dis_d: "No major disabilities have been diagnosed.",
      alg: "None",
      alg_d: "No allergies have been detected in this patient.",
      cdi: "None",
      cdi_d: "No diseases have been diagnosed at the moment.",
      notes: "No notes.",
    };
    dataCore.medical.push(M);
  }

  private async printRecord() {
    this.printing = true;
    dataCore.securityPrintCount++;
    const count = dataCore.securityPrintCount;
    this.playSound("sound/items/poster_being_created.ogg", 100, true);
    await this.sleep(30);
    let info = `<CENTER><B>Security Record - (SR-${count})</B></CENTER><BR>${this.generalPrintout()}`;
    let name: string;
    if (this.active2 && dataCore.security.includes(this.active2)) {
      const S = this.active2.fields;
      info += `<BR>\n<CENTER><B>Security Data</B></CENTER><BR>\nCriminal Status: ${S.criminal}`;
      info += `<BR>\n<BR>\nMinor Crimes:<BR>\n${crimeTable(S.mi_crim, "", () => "")}`;
      info += `<BR>\nMajor Crimes: <BR>\n${crimeTable(S.ma_crim, "", () => "")}`;
      info += `<BR>\nImportant Notes:<BR>\n\t${S.notes}<BR>\n<BR>\n<CENTER><B>Comments/Log</B></CENTER><BR>${this.commentsPrintout()}`;
      name = `SR-${count} '${this.active1?.fields.name}'`;
    } else {
      info += "<B>Security Record Lost!</B><BR>";
      name = `SR-${count} 'Record Lost'`;
    }
    printPaper(this, `${info}</TT>`, name);
    this.printing = false;
  }

  /** "Print Poster" and "Print Missing": an alias, a header and a description, then the poster three seconds on */
  private async printPoster(user: Mob, missing: boolean) {
    const title = missing ? "Print Missing Persons Poster" : "Print Wanted Poster";
    const wantedName = strippedInput(await prompts.text(user, title, `Please enter an alias for the ${missing ? "missing person" : "criminal"}:`, MAX_MESSAGE_LEN, String(this.active1?.fields.name ?? "")));
    if (!wantedName) return;
    let defaultDescription: string;
    if (missing) defaultDescription = `A poster declaring ${wantedName} to be a missing individual, missed by Nanotrasen. Report any sightings to security immediately.`;
    else {
      // Without a security record the original errors out here
      if (!this.active2) return;
      defaultDescription = `A poster declaring ${wantedName} to be a dangerous individual, wanted by Nanotrasen. Report any sightings to security immediately.`;
      const majorCrimes = this.active2.fields.ma_crim ?? [];
      const minorCrimes = this.active2.fields.mi_crim ?? [];
      if (majorCrimes.length + minorCrimes.length) defaultDescription += `\n${wantedName} is wanted for the following crimes:\n`;
      if (minorCrimes.length) {
        defaultDescription += "\nMinor Crimes:";
        for (const c of minorCrimes) defaultDescription += `\n${c.crimeName}\n${c.crimeDetails}\n`;
      }
      if (majorCrimes.length) {
        defaultDescription += "\nMajor Crimes:";
        for (const c of majorCrimes) defaultDescription += `\n${c.crimeName}\n${c.crimeDetails}\n`;
      }
    }
    const headerText = strippedInput(await prompts.text(user, title, "Please enter Poster Heading (Max 7 Chars):", 8, missing ? "MISSING" : "WANTED"), 8);
    const info = e((await prompts.text(user, title, "Please input a description for the poster:", MAX_MESSAGE_LEN, defaultDescription)) ?? "").trim();
    if (!info) return;
    this.playSound("sound/items/poster_being_created.ogg", 100, true);
    this.printing = true;
    await this.sleep(30);
    // Make sure the record still exists
    if (this.active1 && dataCore.general.includes(this.active1)) {
      const photo = photoOf(this.active1, "photo_front");
      // A record without a photo errors out with the printer still busy
      if (!photo) return;
      printWantedPoster(this.loc, missing, photo.picture, wantedName, info, headerText);
    }
    this.printing = false;
  }

  /** get_photo(): a silicon picks one of its pictures; anyone else holds the photo */
  private async getPhoto(user: Mob) {
    if (isSilicon(user)) {
      const selection = user.aicamera ? await user.aicamera.selectPicture(user) : null;
      if (!selection) return null;
      const P = world.spawn<Photo>("/obj/item/photo", null);
      P.setPicture(selection, true, true);
      return P;
    }
    const held = user.getActiveHeld();
    return held instanceof Photo ? held : null;
  }

  /** print_photo(): the photo on file, two seconds on, dropped off a little askew */
  private async printPhoto(picture: Picture | null, personName: string) {
    if (this.printing) return;
    this.printing = true;
    await this.sleep(20);
    const P = world.spawn<Photo>("/obj/item/photo", this.getTurf());
    if (picture) P.setPicture({ ...picture, name: personName, desc: `The photo on file for ${personName}.`, caption: "" }, true, true);
    P.pixelX = rand(-10, 10);
    P.pixelY = rand(-10, 10);
    this.printing = false;
  }

  private sleep(ds: number) {
    return new Promise<void>((resolve) => this.addTimer(resolve, ds));
  }

  /** "Edit Field": false when a prompt's answer is refused */
  private async editField(user: Mob, f: string, params: Record<string, unknown>) {
    const a1 = this.active1;
    const a2 = this.active2;
    const title = "Secure. records";
    switch (f) {
      case "name": {
        if (!a1 && !a2) break;
        const t1 = e((await prompts.text(user, title, "Please input name:", MAX_MESSAGE_LEN, String(a1?.fields.name ?? ""))) ?? "").slice(0, MAX_MESSAGE_LEN - 1);
        if (!this.canUse(user, t1, a1)) return false;
        if (this.active1) this.active1.fields.name = t1;
        if (this.active2) this.active2.fields.name = t1;
        break;
      }
      case "id": {
        if (!a1 && !a2) break;
        const t1 = strippedInput(await prompts.text(user, title, "Please input id:", MAX_MESSAGE_LEN, String(a1?.fields.id ?? "")));
        if (!this.canUse(user, t1, a1)) return false;
        if (this.active1) this.active1.fields.id = t1;
        if (this.active2) this.active2.fields.id = t1;
        break;
      }
      case "fingerprint": {
        if (!a1) break;
        const t1 = strippedInput(await prompts.text(user, title, "Please input fingerprint hash:", MAX_MESSAGE_LEN, String(a1.fields.fingerprint ?? "")));
        if (!this.canUse(user, t1, a1)) return false;
        a1.fields.fingerprint = t1;
        break;
      }
      case "gender":
        if (a1) a1.fields.gender = a1.fields.gender === "Male" ? "Female" : a1.fields.gender === "Female" ? "Other" : "Male";
        break;
      case "age": {
        if (!a1) break;
        const t1 = await prompts.num(user, title, "Please input age:");
        if (t1 === null || !this.canUse(user, "age", a1)) return false;
        a1.fields.age = t1;
        break;
      }
      case "species": {
        if (!a1) break;
        const t1 = await prompts.choose(user, "Species Selection", roundstartRaces().map((s) => s.id));
        if (!this.canUse(user, t1, a1)) return false;
        a1.fields.species = t1!;
        break;
      }
      case "show_photo_front":
      case "show_photo_side":
        photoOf(a1, f === "show_photo_front" ? "photo_front" : "photo_side")?.show(user);
        break;
      case "upd_photo_front":
      case "upd_photo_side": {
        const photo = await this.getPhoto(user);
        if (!photo || !this.active1) break;
        const key = f === "upd_photo_front" ? "photo_front" : "photo_side";
        photoOf(this.active1, key)?.qdel();
        // Lets center it to a 32x32: the middle tile, measured by the width both ways
        if (photo.picture) centreTile(photo.picture);
        this.active1.fields[key] = photo;
        break;
      }
      case "print_photo_front":
      case "print_photo_side": {
        const P = photoOf(a1, f === "print_photo_front" ? "photo_front" : "photo_side");
        if (P) await this.printPhoto(P.picture, String(a1!.fields.name));
        break;
      }
      case "mi_crim_add":
      case "ma_crim_add": {
        if (!a1) break;
        const kind = f === "mi_crim_add" ? "minor" : "major";
        const t1 = strippedInput(await prompts.text(user, title, `Please input ${kind} crime names:`, MAX_MESSAGE_LEN));
        const t2 = strippedInput(await prompts.text(user, title, `Please input ${kind} crime details:`, MAX_MESSAGE_LEN));
        if (!this.canUse(user, t1, null, a2)) return false;
        const crime = dataCore.createCrimeEntry(t1, t2, String(this.authenticated), stationTime(world.time));
        if (kind === "minor") dataCore.addMinorCrime(a1.fields.id, crime);
        else dataCore.addMajorCrime(a1.fields.id, crime);
        investigateLog(this, `New ${kind === "minor" ? "Minor" : "Major"} Crime: <strong>${t1}</strong>: ${t2} | Added to ${a1.fields.name} by ${keyName(user)}`, InvestigateSubject.Records);
        break;
      }
      case "mi_crim_delete":
      case "ma_crim_delete":
        if (!a1 || !params.cdataid) break;
        if (!this.canUse(user, "delete", null, a2)) return false;
        if (f === "mi_crim_delete") dataCore.removeMinorCrime(a1.fields.id, params.cdataid);
        else dataCore.removeMajorCrime(a1.fields.id, params.cdataid);
        break;
      case "citation_add": {
        if (!a1) break;
        const t1 = strippedInput(await prompts.text(user, title, "Please input citation crime:", MAX_MESSAGE_LEN));
        let fine = Math.floor((await prompts.num(user, title, "Please input citation fine:")) ?? 0);
        if (!fine || fine < 0) {
          user.toChat("<span class='warning'>You're pretty sure that's not how money works.</span>");
          return false;
        }
        fine = Math.min(fine, this.maxFine);
        if (!this.canUse(user, t1, null, a2)) return false;
        const crime = dataCore.createCrimeEntry(t1, "", String(this.authenticated), stationTime(world.time), fine);
        recordHooks.notify?.(this, "Security Citation", "Citation Server", String(a1.fields.name), `You have been fined ${fine} credits for '${t1}'. Fines may be paid at security.`);
        dataCore.addCitation(a1.fields.id, crime);
        investigateLog(this, `New Citation: <strong>${t1}</strong> Fine: ${fine} | Added to ${a1.fields.name} by ${keyName(user)}`, InvestigateSubject.Records);
        break;
      }
      case "notes": {
        if (!a2) break;
        const t1 = strippedInput(await prompts.text(user, title, "Please summarize notes:", MAX_MESSAGE_LEN, String(a2.fields.notes ?? "")));
        if (!this.canUse(user, t1, null, a2)) return false;
        a2.fields.notes = t1;
        break;
      }
      case "criminal":
        if (!a2) break;
        this.temp = "<h5>Criminal Status:</h5><ul>";
        for (const [key, status] of Object.entries(CRIMINAL_CHOICES)) this.temp += `<li>${link(SecurityChoice.ChangeCriminalStatus, status, { criminal2: key })}</li>`;
        this.temp += "</ul>";
        break;
      case "rank":
        if (a1 && RANK_CHANGERS.includes(this.rank ?? "")) {
          this.temp = "<h5>Rank:</h5><ul>";
          for (const rank of ALL_JOBS) this.temp += `<li>${link(SecurityChoice.ChangeRank, rank, { rank })}</li>`;
          this.temp += "</ul>";
        } else await prompts.alert(user, "You do not have the required rank to do this!", "", ["OK"]);
        break;
    }
    return true;
  }

  /** The choices of the temporary menus; anything else is not working */
  private temporaryMenu(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action as SecurityChoice) {
      case SecurityChoice.ChangeRank:
        if (this.active1) {
          this.active1.fields.rank = String(params.rank);
          // The menu's links carry no real rank, so this clears it
          if (ALL_JOBS.includes(String(params.rank))) this.active1.fields.real_rank = undefined;
        }
        break;
      case SecurityChoice.ChangeCriminalStatus:
        if (this.active2) {
          const old = this.active2.fields.criminal;
          const status = CRIMINAL_CHOICES[String(params.criminal2)];
          if (status) this.active2.fields.criminal = status;
          investigateLog(this, `${this.active1?.fields.name} has been set from ${old} to ${this.active2.fields.criminal} by ${keyName(user)}.`, InvestigateSubject.Records);
        }
        break;
      case SecurityChoice.DeleteRecordSecurityExecute:
        investigateLog(this, `${keyName(user)} has deleted the security records for ${this.active1?.fields.name}.`, InvestigateSubject.Records);
        if (this.active2) {
          dataCore.deleteRecord(this.active2);
          this.active2 = null;
        }
        break;
      case SecurityChoice.DeleteRecordAllExecute:
        if (this.active1) {
          investigateLog(this, `${keyName(user)} has deleted all records for ${this.active1.fields.name}.`, InvestigateSubject.Records);
          const M = dataCore.medical.find((R) => R.fields.name === this.active1!.fields.name || R.fields.id === this.active1!.fields.id);
          if (M) dataCore.deleteRecord(M);
          dataCore.deleteRecord(this.active1);
          this.active1 = null;
        }
        if (this.active2) {
          dataCore.deleteRecord(this.active2);
          this.active2 = null;
        }
        break;
      default:
        this.temp = "This function does not appear to be working at the moment. Our apologies.";
    }
  }

  override empAct(severity: number) {
    super.empAct(severity);
    this.scramble(severity, 8, (R, which) => {
      switch (which) {
        case 1:
          R.fields.name = prob(10) ? pick([lizardName(true), lizardName(false)]) : `${pick([pick(namesFile("first_male")), pick(namesFile("first_female"))])} ${pick(namesFile("last"))}`;
          break;
        case 2:
          R.fields.gender = pick(["Male", "Female", "Other"]);
          break;
        case 3:
          R.fields.age = rand(5, 85);
          break;
        case 4:
          R.fields.criminal = pick(Object.values(CriminalStatus));
          break;
        case 5:
          R.fields.p_stat = pick(["*Unconscious*", "Active", "Physically Unfit"]);
          break;
        case 6:
          R.fields.m_stat = pick(["*Insane*", "*Unstable*", "*Watch*", "Stable"]);
          break;
        case 7:
          R.fields.species = pick(roundstartRaces()).id;
          break;
        case 8: {
          const G = dataCore.general.length ? pick(dataCore.general) : null;
          R.fields.photo_front = G?.fields.photo_front;
          R.fields.photo_side = G?.fields.photo_side;
          break;
        }
      }
    });
  }
}

/** The security console's crop of an updated photo: the middle 32 pixels, using the width for both axes */
function centreTile(picture: Picture) {
  const offset = Math.floor((picture.w - 1) / 2);
  picture.atoms = picture.atoms.filter((a) => a.x === offset && a.y === offset).map((a) => ({ ...a, x: 0, y: 0 }));
  picture.w = picture.h = 1;
}

enum MedicalScreen {
  Main = 1,
  List = 2,
  Maintenance = 3,
  Record = 4,
  Viruses = 5,
  Medbots = 6,
}

/** The menus' choices */
const PHYSICAL_STATUS: Record<string, string> = { deceased: "*Deceased*", unconscious: "*Unconscious*", active: "Active", unfit: "Physically Unfit" };
const MENTAL_STATUS: Record<string, string> = { insane: "*Insane*", unstable: "*Unstable*", watch: "*Watch*", stable: "Stable" };
const BLOOD_TYPES: Record<string, string> = { an: "A-", bn: "B-", abn: "AB-", on: "O-", ap: "A+", bp: "B+", abp: "AB+", op: "O+" };

/** The medical record's prompted fields: the prompt, and whether it belongs to the general record */
const MEDICAL_FIELDS: Record<string, [string, boolean]> = {
  fingerprint: ["Please input fingerprint hash:", true],
  species: ["Please input species name", true],
  mi_dis: ["Please input minor disabilities list:", false],
  mi_dis_d: ["Please summarize minor dis.:", false],
  ma_dis: ["Please input major disabilities list:", false],
  ma_dis_d: ["Please summarize major dis.:", false],
  alg: ["Please state allergies:", false],
  alg_d: ["Please summarize allergies:", false],
  cdi: ["Please state diseases:", false],
  cdi_d: ["Please summarize diseases:", false],
  notes: ["Please summarize notes:", false],
  b_dna: ["Please input DNA hash:", false],
};

/** /obj/machinery/computer/med_data */
export class MedicalRecordsConsole extends RecordsConsole implements UIHost {
  override type = "/obj/machinery/computer/med_data";
  /** id_insert_scan()'s card: it sits there, and alt-click gives it back */
  insertedScanId: IdCard | null = null;

  protected get records() {
    return dataCore.medical;
  }

  uiTitle() {
    return "Medical Records Console";
  }

  override attackHand(user: Mob) {
    const opened = super.attackHand(user);
    if (opened && user.isType("/mob/living")) this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
    return opened;
  }

  override attackBy(I: Item, user: Mob) {
    if (I instanceof IdCard) {
      this.idInsertScan(user);
      return true;
    }
    return super.attackBy(I, user);
  }

  /** id_insert_scan() */
  private idInsertScan(user: Mob) {
    const I = user.getActiveHeld();
    if (!(I instanceof IdCard)) return;
    if (this.insertedScanId) {
      user.toChat("<span class='warning'>There's already an ID card in the console!</span>");
      return;
    }
    if (!user.transferItemTo(I, this)) return;
    this.insertedScanId = I;
    user.visibleMessage(`<span class='notice'>${e(user.name)} inserts an ID card into the console.</span>`, "<span class='notice'>You insert the ID card into the console.</span>");
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    updateUIs(this);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.insertedScanId) l.push("<span class='notice'>Alt-click to eject the ID card.</span>");
    return l;
  }

  /** AltClick(): id_eject_scan(), which logs the console out */
  override altClick(user: Mob) {
    if (!canUseUI(user, this) || !this.isOperational() || !this.insertedScanId) return super.altClick(user);
    const card = this.insertedScanId;
    card.forceMove(this.getTurf());
    if (!(isSilicon(user)) && user.adjacent(this)) user.putInHands(card);
    this.insertedScanId = null;
    user.visibleMessage(`<span class='notice'>${e(user.name)} gets an ID card from the console.</span>`, "<span class='notice'>You get the ID card from the console.</span>");
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    updateUIs(this);
    this.authenticated = null;
  }

  override exited(thing: import("../../engine/movable").Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (thing === this.insertedScanId) this.insertedScanId = null;
  }

  uiData() {
    const act = (params: Record<string, unknown>, label: string) => link("med", label, params);
    if (this.temp) return { html: `<TT>${this.temp}</TT><BR><BR>${act({ temp: 1 }, "Clear Screen")}` };
    if (!this.authenticated) return { html: act({ login: 1 }, "{Log In}") };
    let dat = "";
    let pictures: Record<string, Picture> = {};
    switch (this.screen) {
      case MedicalScreen.Main:
        dat += `${act({ search: 1 }, "Search Records")}<BR>${act({ screen: 2 }, "List Records")}<BR><BR>${act({ screen: 5 }, "Virus Database")}<BR>${act({ screen: 6 }, "Medbot Tracking")}<BR><BR>${act({ screen: 3 }, "Record Maintenance")}<BR>${act({ logout: 1 }, "{Log Out}")}<BR>`;
        break;
      case MedicalScreen.List: {
        dat += "<table style=\"text-align:center;\" cellspacing=\"0\" width=\"100%\"><tr><th>Records:</th></tr></table>";
        dat += "<table style=\"text-align:center;\" border=\"1\" cellspacing=\"0\" width=\"100%\"><tr>";
        dat += `<th>${act({ choice: "Sorting", sort: "name" }, "Name")}</th><th>${act({ choice: "Sorting", sort: "id" }, "ID")}</th><th>Fingerprints (F) | DNA (D)</th><th>${act({ choice: "Sorting", sort: "bloodtype" }, "Blood Type")}</th><th>Physical Status</th><th>Mental Status</th></tr>`;
        for (const R of sortRecord(dataCore.general, this.sortBy, this.order)) {
          let bloodType = "";
          let bDna = "";
          for (const E of dataCore.medical) {
            if (E.fields.name === R.fields.name && E.fields.id === R.fields.id) {
              bloodType = String(E.fields.blood_type);
              bDna = String(E.fields.b_dna);
            }
          }
          const G = R.fields;
          let background = "background-color:#4F7529;";
          if (G.m_stat === "*Insane*" || G.p_stat === "*Deceased*") background = "background-color:#990000;";
          else if (G.p_stat === "*Unconscious*" || G.m_stat === "*Unstable*") background = "background-color:#CD6500;";
          else if (G.p_stat === "Physically Unfit" || G.m_stat === "*Watch*") background = "background-color:#3BB9FF;";
          dat += `<tr style='${background}'><td>${act({ d_rec: G.id }, String(G.name))}</td><td>${G.id}</td><td><b>F:</b> ${G.fingerprint}<BR><b>D:</b> ${bDna}</td><td>${bloodType}</td><td>${G.p_stat}</td><td>${G.m_stat}</td></tr>`;
        }
        dat += `</table><hr width='75%' /><HR>${act({ screen: 1 }, "Back")}`;
        break;
      }
      case MedicalScreen.Maintenance:
        dat += `<B>Records Maintenance</B><HR>\n${act({ back: 1 }, "Backup To Disk")}<BR>\n${act({ u_load: 1 }, "Upload From Disk")}<BR>\n${act({ del_all: 1 }, "Delete All Records")}<BR>\n<BR>\n${act({ screen: 1 }, "Back")}`;
        break;
      case MedicalScreen.Record: {
        dat += "<table><tr><td><b><font size='4'>Medical Record</font></b></td></tr>";
        const field = (f: string, value: unknown) => act({ field: f }, `&nbsp;${value}&nbsp;`);
        if (this.active1 && dataCore.general.includes(this.active1)) {
          pictures = this.photos();
          const G = this.active1.fields;
          dat += `<tr><td>Name:</td><td>${G.name}</td>`;
          dat += `<td>${act({ field: "show_photo_front" }, "<canvas data-picture='photo_front' width='80' style='border:4px solid'></canvas>")}</td>`;
          dat += `<td>${act({ field: "show_photo_side" }, "<canvas data-picture='photo_side' width='80' style='border:4px solid'></canvas>")}</td></tr>`;
          dat += `<tr><td>ID:</td><td>${G.id}</td></tr>`;
          dat += `<tr><td>Gender:</td><td>${field("gender", G.gender)}</td></tr>`;
          dat += `<tr><td>Age:</td><td>${field("age", G.age)}</td></tr>`;
          dat += `<tr><td>Species:</td><td>${field("species", G.species)}</td></tr>`;
          dat += `<tr><td>Fingerprint:</td><td>${field("fingerprint", G.fingerprint)}</td></tr>`;
          dat += `<tr><td>Physical Status:</td><td>${field("p_stat", G.p_stat)}</td></tr>`;
          dat += `<tr><td>Mental Status:</td><td>${field("m_stat", G.m_stat)}</td></tr>`;
        } else dat += "<tr><td>General Record Lost!</td></tr>";
        dat += "<tr><td><br><b><font size='4'>Medical Data</font></b></td></tr>";
        if (this.active2 && dataCore.medical.includes(this.active2)) {
          const M = this.active2.fields;
          dat += `<tr><td>Blood Type:</td><td>${field("blood_type", M.blood_type)}</td></tr>`;
          dat += `<tr><td>DNA:</td><td>${field("b_dna", M.b_dna)}</td></tr>`;
          dat += `<tr><td><br>Minor Disabilities:</td><td><br>${field("mi_dis", M.mi_dis)}</td></tr>`;
          dat += `<tr><td>Details:</td><td>${field("mi_dis_d", M.mi_dis_d)}</td></tr>`;
          dat += `<tr><td><br>Major Disabilities:</td><td><br>${field("ma_dis", M.ma_dis)}</td></tr>`;
          dat += `<tr><td>Details:</td><td>${field("ma_dis_d", M.ma_dis_d)}</td></tr>`;
          dat += `<tr><td><br>Allergies:</td><td><br>${field("alg", M.alg)}</td></tr>`;
          dat += `<tr><td>Details:</td><td>${field("alg_d", M.alg_d)}</td></tr>`;
          dat += `<tr><td><br>Current Diseases:</td><td><br>${field("cdi", M.cdi)}</td></tr>`;
          dat += `<tr><td>Details:</td><td>${field("cdi_d", M.cdi_d)}</td></tr>`;
          dat += `<tr><td><br>Important Notes:</td><td><br>${field("notes", M.notes)}</td></tr>`;
          dat += "<tr><td><br><b><font size='4'>Comments/Log</font></b></td></tr>";
          recordComments(this.active2).forEach((c, i) => {
            dat += `<tr><td>${c}</td></tr><tr><td>${act({ del_c: i + 1 }, "Delete Entry")}</td></tr>`;
          });
          dat += `<tr><td>${act({ add_c: 1 }, "Add Entry")}</td></tr>`;
          dat += `<tr><td><br>${act({ del_r: 1 }, "Delete Record (Medical Only)")}</td></tr>`;
        } else {
          dat += "<tr><td>Medical Record Lost!</tr>";
          dat += `<tr><td><br>${act({ new: 1 }, "New Record")}</td></tr>`;
        }
        dat += `<tr><td>${act({ print_p: 1 }, "Print Record")}</td></tr><tr><td>${act({ screen: 2 }, "Back")}</td></tr></table>`;
        break;
      }
      case MedicalScreen.Viruses:
        dat += "<CENTER><B>Virus Database</B></CENTER>";
        for (const Dt of ["/datum/disease", ...subtypesOf("/datum/disease")]) {
          // Advance diseases are left out of the database no one uses
          if (Dt.startsWith("/datum/disease/advance")) continue;
          const Dis = new Disease(Dt);
          if (!Dis.desc) continue;
          dat += `<br>${act({ vir: Dt }, Dis.name)}`;
        }
        dat += `<br>${act({ screen: 1 }, "Back")}`;
        break;
      case MedicalScreen.Medbots: {
        dat += `<center><b>Medical Robot Monitor</b></center>${act({ screen: 1 }, "Back")}<br><b>Medical Robots:</b>`;
        let bdat = "";
        for (const M of world.instancesOf(Medbot)) {
          // Only the medibots on the same z-level as the computer
          if (M.stat === Stat.Dead || M.z !== this.z) continue;
          const bl = M.getTurf();
          if (!bl) continue;
          bdat += `${e(M.name)} - <b>[${bl.x},${bl.y}]</b> - ${M.on ? "Online" : "Offline"}<br>`;
          bdat += M.reagentGlass && M.useBeaker ? `Reservoir: [${M.reagentGlass.reagents.total}/${M.reagentGlass.reagents.maxVolume}]<br>` : "Using Internal Synthesizer.<br>";
        }
        dat += bdat ? `<br>${bdat}` : "<br><center>None detected</center>";
        break;
      }
    }
    return { html: dat, pictures };
  }

  /** canUseMedicalRecordsConsole(): something typed, still logged in and in reach, the same records open */
  private canUse(user: Mob, message: unknown, record1: DataRecord | null = null, record2: DataRecord | null = null) {
    if (!message || !this.authenticated || !canUseUI(user, this)) return false;
    return (!record1 || record1 === this.active1) && (!record2 || record2 === this.active2);
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "med") return false;
    this.dropLostRecords();
    if (!this.inReach(user)) return false;
    if (params.temp) this.temp = null;
    else if (params.logout) this.logOut();
    else if (params.choice === "Sorting") this.sorting(String(params.sort));
    else if (params.login) this.logIn(user, 1, 1);
    if (this.authenticated && (await this.authenticatedAct(user, params)) === false) return false;
    updateUIs(this);
    return true;
  }

  private async authenticatedAct(user: Mob, params: Record<string, unknown>) {
    const title = "Med. records";
    if (params.screen) {
      this.screen = Math.max(1, Number(params.screen));
      this.active1 = this.active2 = null;
    } else if (params.vir) {
      const Dis = new Disease(String(params.vir));
      const AfS = Dis.viableMobtypes.map((M) => ` ${initial(M, "name")};`).join("");
      this.temp = `<b>Name:</b> ${Dis.name}\n<BR><b>Number of stages:</b> ${Dis.maxStages}\n<BR><b>Spread:</b> ${Dis.spreadText} Transmission\n<BR><b>Possible Cure:</b> ${Dis.cureText || "none"}\n<BR><b>Affected Lifeforms:</b>${AfS}\n<BR>\n<BR><b>Notes:</b> ${Dis.desc}\n<BR>\n<BR><b>Severity:</b> ${Dis.severity}`;
    } else if (params.del_all) {
      this.temp = `Are you sure you wish to delete all records?<br>\n\t${link("med", "Yes", { temp: 1, del_all2: 1 })}<br>\n\t${link("med", "No", { temp: 1 })}<br>`;
    } else if (params.del_all2) {
      investigateLog(this, `${keyName(user)} has deleted all medical records.`, InvestigateSubject.Records);
      dataCore.medical.length = 0;
      this.temp = "All records deleted.";
    } else if (params.field) {
      return this.editField(user, String(params.field));
    } else if (params.p_stat) {
      if (this.active1 && PHYSICAL_STATUS[String(params.p_stat)]) this.active1.fields.p_stat = PHYSICAL_STATUS[String(params.p_stat)];
    } else if (params.m_stat) {
      if (this.active1 && MENTAL_STATUS[String(params.m_stat)]) this.active1.fields.m_stat = MENTAL_STATUS[String(params.m_stat)];
    } else if (params.blood_type) {
      if (this.active2 && BLOOD_TYPES[String(params.blood_type)]) this.active2.fields.blood_type = BLOOD_TYPES[String(params.blood_type)];
    } else if (params.del_r) {
      if (this.active2) this.temp = `Are you sure you wish to delete the record (Medical Portion Only)?<br>\n\t${link("med", "Yes", { temp: 1, del_r2: 1 })}<br>\n\t${link("med", "No", { temp: 1 })}<br>`;
    } else if (params.del_r2) {
      investigateLog(this, `${keyName(user)} has deleted the medical records for ${this.active1?.fields.name}.`, InvestigateSubject.Records);
      if (this.active2) {
        dataCore.deleteRecord(this.active2);
        this.active2 = null;
      }
    } else if (params.d_rec) {
      this.active1 = findRecord("id", String(params.d_rec), dataCore.general);
      if (this.active1) this.active2 = findRecord("id", String(params.d_rec), dataCore.medical);
      if (!this.active2) this.active1 = null;
      this.screen = MedicalScreen.Record;
    } else if (params.new) {
      if (this.active1 && !this.active2) {
        const R = new DataRecord();
        R.fields = {
          name: this.active1.fields.name,
          id: this.active1.fields.id,
          blood_type: "Unknown",
          b_dna: "Unknown",
          mi_dis: "None",
          mi_dis_d: "No minor disabilities have been diagnosed.",
          ma_dis: "None",
          ma_dis_d: "No major disabilities have been diagnosed.",
          alg: "None",
          alg_d: "No allergies have been detected in this patient.",
          cdi: "None",
          cdi_d: "No diseases have been diagnosed at the moment.",
          notes: "No notes.",
        };
        R.name = `Medical Record #${R.fields.id}`;
        dataCore.medical.push(R);
        this.active2 = R;
        this.screen = MedicalScreen.Record;
      }
    } else if (params.add_c) {
      if (!this.active2 || !dataCore.medical.includes(this.active2)) return false;
      const a2 = this.active2;
      const t1 = strippedInput(await prompts.text(user, title, "Add Comment:", MAX_MESSAGE_LEN));
      if (!this.canUse(user, t1, null, a2)) return false;
      addComment(a2, `${commentStamp(this.authenticated, this.rank)}<BR>${t1}`);
    } else if (params.del_c) {
      const key = `com_${Number(params.del_c)}` as const;
      if (this.active2?.fields[key]) this.active2.fields[key] = "<B>Deleted</B>";
    } else if (params.search) {
      let t1 = strippedInput(await prompts.text(user, title, "Search String: (Name, DNA, or ID)", MAX_MESSAGE_LEN));
      if (!this.canUse(user, t1)) return false;
      this.active1 = this.active2 = null;
      t1 = t1.toLowerCase();
      for (const R of dataCore.medical) {
        if (String(R.fields.name).toLowerCase() === t1 || t1 === String(R.fields.id).toLowerCase() || t1 === String(R.fields.b_dna).toLowerCase()) this.active2 = R;
      }
      if (!this.active2) this.temp = `Could not locate record ${e(t1)}.`;
      else {
        for (const E of dataCore.general) if (E.fields.name === this.active2.fields.name || E.fields.id === this.active2.fields.id) this.active1 = E;
        this.screen = MedicalScreen.Record;
      }
    } else if (params.print_p) {
      if (!this.printing) await this.printRecord();
    }
    return true;
  }

  private async editField(user: Mob, f: string) {
    const a1 = this.active1;
    const a2 = this.active2;
    const title = "Med. records";
    const prompted = MEDICAL_FIELDS[f];
    if (prompted) {
      const [prompt, general] = prompted;
      const R = general ? a1 : a2;
      if (!R) return true;
      const key = f as "fingerprint" | "species" | "notes";
      const t1 = strippedInput(await prompts.text(user, title, prompt, MAX_MESSAGE_LEN, String(R.fields[key] ?? "")));
      if (!(general ? this.canUse(user, t1, a1) : this.canUse(user, t1, null, a2))) return false;
      R.fields[key] = t1;
      return true;
    }
    switch (f) {
      case "gender":
        if (a1) a1.fields.gender = a1.fields.gender === "Male" ? "Female" : a1.fields.gender === "Female" ? "Other" : "Male";
        break;
      case "age": {
        if (!a1) break;
        const t1 = await prompts.num(user, title, "Please input age:");
        if (!this.canUse(user, t1, a1)) return false;
        a1.fields.age = t1!;
        break;
      }
      case "p_stat":
        if (a1) this.temp = `<B>Physical Condition:</B><BR>\n\t${Object.entries(PHYSICAL_STATUS).map(([k, v]) => link("med", v, { temp: 1, p_stat: k })).join("<BR>\n\t")}<BR>`;
        break;
      case "m_stat":
        if (a1) this.temp = `<B>Mental Condition:</B><BR>\n\t${Object.entries(MENTAL_STATUS).map(([k, v]) => link("med", v, { temp: 1, m_stat: k })).join("<BR>\n\t")}<BR>`;
        break;
      case "blood_type":
        if (a2) {
          const pair = (n: string, p: string) => `${link("med", BLOOD_TYPES[n], { temp: 1, blood_type: n })} ${link("med", BLOOD_TYPES[p], { temp: 1, blood_type: p })}`;
          this.temp = `<B>Blood Type:</B><BR>\n\t${pair("an", "ap")}<BR>\n\t${pair("bn", "bp")}<BR>\n\t${pair("abn", "abp")}<BR>\n\t${pair("on", "op")}<BR>`;
        }
        break;
      case "show_photo_front":
      case "show_photo_side":
        photoOf(a1, f === "show_photo_front" ? "photo_front" : "photo_side")?.show(user);
        break;
    }
    return true;
  }

  private async printRecord() {
    this.printing = true;
    dataCore.medicalPrintCount++;
    const count = dataCore.medicalPrintCount;
    this.playSound("sound/items/poster_being_created.ogg", 100, true);
    await new Promise<void>((resolve) => this.addTimer(resolve, 30));
    let info = `<CENTER><B>Medical Record - (MR-${count})</B></CENTER><BR>${this.generalPrintout()}`;
    let name: string;
    if (this.active2 && dataCore.medical.includes(this.active2)) {
      const M = this.active2.fields;
      info += `<BR>\n<CENTER><B>Medical Data</B></CENTER><BR>\nBlood Type: ${M.blood_type}<BR>\nDNA: ${M.b_dna}<BR>\n<BR>\nMinor Disabilities: ${M.mi_dis}<BR>\nDetails: ${M.mi_dis_d}<BR>\n<BR>\nMajor Disabilities: ${M.ma_dis}<BR>\nDetails: ${M.ma_dis_d}<BR>\n<BR>\nAllergies: ${M.alg}<BR>\nDetails: ${M.alg_d}<BR>\n<BR>\nCurrent Diseases: ${M.cdi} (per disease info placed in log/comment section)<BR>\nDetails: ${M.cdi_d}<BR>\n<BR>\nImportant Notes:<BR>\n\t${M.notes}<BR>\n<BR>\n<CENTER><B>Comments/Log</B></CENTER><BR>`;
      info += this.commentsPrintout();
      name = `MR-${count} '${this.active1?.fields.name}'`;
    } else {
      info += "<B>Medical Record Lost!</B><BR>";
      name = `MR-${count} 'Record Lost'`;
    }
    printPaper(this, `${info}</TT>`, name);
    this.printing = false;
  }

  override empAct(severity: number) {
    super.empAct(severity);
    this.scramble(severity, 6, (R, which) => {
      switch (which) {
        case 1:
          // random_unique_lizard_name() and random_unique_name() take "Male" for neither sex
          R.fields.name = prob(10) ? lizardName(R.fields.gender === "male") : randomName(String(R.fields.gender));
          break;
        case 2:
          R.fields.gender = pick(["Male", "Female", "Other"]);
          break;
        case 3:
          R.fields.age = rand(AGE_MIN, AGE_MAX);
          break;
        case 4:
          R.fields.blood_type = randomBloodType();
          break;
        case 5:
          R.fields.p_stat = pick(["*Unconscious*", "Active", "Physically Unfit"]);
          break;
        case 6:
          R.fields.m_stat = pick(["*Insane*", "*Unstable*", "*Watch*", "Stable"]);
          break;
      }
    });
  }
}

enum WarrantChoice {
  Login = "Login",
  Logout = "Logout",
  Pay = "Pay",
}

/** warrant.dm: the security warrant console, where the crew look up (and pay) their own record */
export class WarrantConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/warrant";
  uiKind = "browse";
  uiSize: [number, number] = [600, 400];
  authenticated: string | null = null;
  current: DataRecord | null = null;

  uiTitle() {
    return "Security Warrant Console";
  }

  uiData() {
    let dat = "Logged in as: ";
    if (!this.authenticated) return { html: `${dat}${link(WarrantChoice.Login, "------------")}<hr>` };
    dat += `${link(WarrantChoice.Logout, String(this.authenticated))}<hr>`;
    const R = this.current?.fields;
    if (!R) return { html: `${dat}<span>** No security record found for this ID **</span>` };
    const criminal = String(R.criminal ?? "");
    const background = criminal === "" ? "''" : CRIMINAL_BACKGROUND[criminal] ?? "";
    const notice = criminal === CriminalStatus.Arrest ? "<br>**REPORT TO THE BRIG**" : "";
    dat += "<font size='4'><b>Warrant Data</b></font>";
    dat += `<table><tr><td>Name:</td><td>&nbsp;${R.name}&nbsp;</td></tr><tr><td>ID:</td><td>&nbsp;${R.id}&nbsp;</td></tr></table>`;
    dat += `Criminal Status:<br><div style='${background} padding: 3px; text-align: center;'><strong>${criminal}${notice}</strong></div>`;
    dat += "<br><br>Citations:<table style=\"text-align:center;\" border=\"1\" cellspacing=\"0\" width=\"100%\"><tr><th>Crime</th><th>Fine</th><th>Author</th><th>Time Added</th><th>Amount Due</th><th>Make Payment</th></tr>";
    for (const c of R.citation ?? []) {
      const owed = c.fine - c.paid;
      dat += `<tr><td>${c.crimeName}</td><td>$${c.fine}</td><td>${c.author}</td><td>${c.time}</td>`;
      dat += owed > 0 ? `<td>$${owed}</td><td>${link(WarrantChoice.Pay, "[Pay]", { field: "citation_pay", cdataid: c.dataId })}</td>` : "<td colspan='2'>All Paid Off</td>";
      dat += "</tr>";
    }
    dat += "</table>";
    dat += `<br>Minor Crimes:${crimeTable(R.mi_crim, "", () => "")}`;
    dat += `<br>Major Crimes:${crimeTable(R.ma_crim, "", () => "")}`;
    return { html: dat };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action as WarrantChoice) {
      case WarrantChoice.Login: {
        const scan = idCardOf(user);
        // Without a card the original errors out here
        if (!scan) return false;
        this.authenticated = scan.registeredName;
        if (this.authenticated) {
          for (const R of dataCore.security) if (R.fields.name === this.authenticated) this.current = R;
          this.playSound("sound/machines/terminal_on.ogg", 50, false);
        }
        break;
      }
      case WarrantChoice.Logout:
        this.current = null;
        this.authenticated = null;
        this.playSound("sound/machines/terminal_off.ogg", 50, false);
        break;
      case WarrantChoice.Pay:
        payWithHolochip(this, user, this.current, Number(params.cdataid));
        break;
      default:
        return false;
    }
    updateUIs(this);
    return true;
  }
}

/** crew monitoring console: suit sensors */
export class CrewMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/crew";
  uiKind = "crewmonitor";
  uiSize: [number, number] = [520, 520];
  uiData() {
    return crewMonitorData();
  }
  uiAct() {
    return false;
  }
}

/** GLOB.crewmonitor: everyone on the station (and CentCom) with their suit sensors on, at their sensor level */
export function crewMonitorData() {
  const out: unknown[] = [];
  for (const m of world.mobs) {
    if (!(m instanceof Human) || m.z !== world.stationZ && m.z !== 1) continue;
    const u = m.slots.w_uniform;
    const mode = u instanceof Clothing ? u.sensorMode : 0;
    if (!mode) continue;
    const card = m.getIdCard();
    out.push({
      name: card?.registeredName ?? "Unknown",
      job: card?.assignment ?? "",
      alive: m.stat !== Stat.Dead,
      vitals: mode >= 2 ? { oxy: Math.round(m.oxyLoss), tox: Math.round(m.toxLoss), burn: Math.round(m.getFireLoss()), brute: Math.round(m.getBruteLoss()) } : null,
      area: mode >= 3 ? m.getTurf()?.area.name ?? "?" : null,
      pos: mode >= 3 ? [m.x, m.y] : null,
    });
  }
  return { crew: out };
}

registerType("/obj/machinery/computer/secure_data", SecurityRecordsConsole);
registerType("/obj/machinery/computer/med_data", MedicalRecordsConsole);
registerType("/obj/machinery/computer/crew", CrewMonitor);
registerType("/obj/machinery/computer/warrant", WarrantConsole);

// Filing cabinets that fill themselves the first time they're opened: the security and medical record cabinets
// print every crew record, and the employment cabinet holds every crew member's employment contract (which a
// lawyer can use to win a soul back from a devil). From modules/paperwork/filingcabinet.dm and contract.dm.
import { world } from "../../engine/world";
import { paperFromHtml } from "../items/paperwork";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { FilingCabinet } from "./cabinets";
import { dataCore, findRecord, recordComments } from "../datacore";
import { Human } from "../mobs/human";

type Paper = Item & { info: string };

/** DM prints a list as "/list" and a missing field as nothing */
const text = (v: unknown) => (Array.isArray(v) ? "/list" : v === undefined || v === null ? "" : String(v));

export class RecordCabinet extends FilingCabinet {
  virgin = true;
  /** populate(): one paper per general record with a matching security or medical record, the first time it's opened */
  populate() {
    if (!this.virgin) return;
    const medical = this.isType("/obj/structure/filingcabinet/medical");
    for (const G of dataCore.general) {
      const R = findRecord("name", G.fields.name, medical ? dataCore.medical : dataCore.security);
      if (!R) continue;
      const g = G.fields;
      const f = R.fields as Record<string, unknown>;
      const p = world.spawn<Paper>("/obj/item/paper", this);
      p.info = `<CENTER><B>${medical ? "Medical" : "Security"} Record</B></CENTER><BR>`;
      p.info += `Name: ${text(g.name)} ID: ${text(g.id)}<BR>\nGender: ${text(g.gender)}<BR>\nAge: ${text(g.age)}<BR>\nFingerprint: ${text(g.fingerprint)}<BR>\nPhysical Status: ${text(g.p_stat)}<BR>\nMental Status: ${text(g.m_stat)}<BR>`;
      if (medical) p.info += `<BR>\n<CENTER><B>Medical Data</B></CENTER><BR>\nBlood Type: ${text(f.blood_type)}<BR>\nDNA: ${text(f.b_dna)}<BR>\n<BR>\nMinor Disabilities: ${text(f.mi_dis)}<BR>\nDetails: ${text(f.mi_dis_d)}<BR>\n<BR>\nMajor Disabilities: ${text(f.ma_dis)}<BR>\nDetails: ${text(f.ma_dis_d)}<BR>\n<BR>\nAllergies: ${text(f.alg)}<BR>\nDetails: ${text(f.alg_d)}<BR>\n<BR>\nCurrent Diseases: ${text(f.cdi)} (per disease info placed in log/comment section)<BR>\nDetails: ${text(f.cdi_d)}<BR>\n<BR>\nImportant Notes:<BR>\n\t${text(f.notes)}<BR>\n<BR>\n<CENTER><B>Comments/Log</B></CENTER><BR>`;
      else p.info += `<BR>\n<CENTER><B>Security Data</B></CENTER><BR>\nCriminal Status: ${text(f.criminal)}<BR>\n<BR>\nMinor Crimes: ${text(f.mi_crim)}<BR>\nDetails: ${text(f.mi_crim_d)}<BR>\n<BR>\nMajor Crimes: ${text(f.ma_crim)}<BR>\nDetails: ${text(f.ma_crim_d)}<BR>\n<BR>\nImportant Notes:<BR>\n\t${text(f.notes)}<BR>\n<BR>\n<CENTER><B>Comments/Log</B></CENTER><BR>`;
      for (const c of recordComments(R)) p.info += `${c}<BR>`;
      p.info += "</TT>";
      p.info = paperFromHtml(p.info);
      p.name = `paper - '${text(g.name)}'`;
      // set inside the loop: someone may open it before the records exist
      this.virgin = false;
    }
  }
  override attackHand(user: Mob) {
    this.populate();
    return super.attackHand(user);
  }
}

/** employment contracts: who they bind */
export function employmentContract(at: import("../../engine/atom").Atom, employee: Human) {
  const c = world.spawn<Paper & { targetUserkey?: string | null; targetName?: string }>("/obj/item/paper/contract/employment", at);
  c.targetUserkey = employee.userkey;
  c.targetName = employee.realName;
  c.name = `paper- ${employee.realName} employment contract`;
  c.info = paperFromHtml(`<center>Conditions of Employment</center><BR><BR><BR><BR>This Agreement is made and entered into as of the date of last signature below, by and between ${e(employee.realName)} (hereafter referred to as SLAVE), and Nanotrasen (hereafter referred to as the omnipresent and helpful watcher of humanity).<BR>WITNESSETH:<BR>WHEREAS, SLAVE is a natural born human or humanoid, possessing skills upon which he can aid the omnipresent and helpful watcher of humanity, who seeks employment in the omnipresent and helpful watcher of humanity.<BR>WHEREAS, the omnipresent and helpful watcher of humanity agrees to sporadically provide payment to SLAVE, in exchange for permanent servitude.<BR>NOW THEREFORE in consideration of the mutual covenants herein contained, and other good and valuable consideration, the parties hereto mutually agree as follows:<BR>In exchange for paltry payments, SLAVE agrees to work for the omnipresent and helpful watcher of humanity, for the remainder of his or her current and future lives.<BR>Further, SLAVE agrees to transfer ownership of his or her soul to the loyalty department of the omnipresent and helpful watcher of humanity.<BR>Should transfership of a soul not be possible, a lien shall be placed instead.<BR>Signed,<BR><i>${e(employee.realName)}</i>`);
  return c;
}

export class EmploymentCabinet extends FilingCabinet {
  override type = "/obj/structure/filingcabinet/employment";
  virgin = true;
  cooldown = false;
  /** fillCurrent(): a contract for everyone in the locked records whose mind is in a human */
  fillCurrent() {
    for (const G of dataCore.locked) {
      const M = G.fields.mindref;
      if (M && M.current instanceof Human) employmentContract(this, M.current);
    }
  }
  override attackHand(user: Mob) {
    if (this.cooldown) {
      user.toChat(`<span class='warning'>${e(this.name)} is jammed, give it a few seconds.</span>`);
      return super.attackHand(user);
    }
    if (this.virgin) {
      this.fillCurrent();
      this.virgin = false;
    }
    // ten seconds, so a devil can't just empty the cabinet for an easy win
    this.cooldown = true;
    this.addTimer(() => (this.cooldown = false), 100);
    return super.attackHand(user);
  }
}

/** New crew get a contract in every employment cabinet (the original's addFile on join) */
world.events.on("latejoin", (h: Human) => {
  for (const c of [...world.instancesOf(EmploymentCabinet)]) if (!c.virgin) employmentContract(c, h);
});

registerType("/obj/structure/filingcabinet/security", RecordCabinet);
registerType("/obj/structure/filingcabinet/medical", RecordCabinet);
registerType("/obj/structure/filingcabinet/employment", EmploymentCabinet);

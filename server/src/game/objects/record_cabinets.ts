// Filing cabinets that fill themselves the first time they're opened: the security and medical record cabinets
// print every crew record, and the employment cabinet holds every crew member's employment contract (which a
// lawyer can use to win a soul back from a devil). From modules/paperwork/filingcabinet.dm and contract.dm.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { FilingCabinet } from "./furniture";
import { datacore, type CrewRecord } from "../machinery/consoles";
import { Human } from "../mobs/human";

type Paper = Item & { info: string };

function personOf(r: CrewRecord) {
  return [...world.mobs].find((m): m is Human => m instanceof Human && m.realName === r.name) ?? null;
}
function generalBlock(r: CrewRecord) {
  const h = personOf(r);
  return `Name: ${e(r.name)} ID: ${r.id}<BR>\nGender: ${h ? h.gender.replace(/^./, (c) => c.toUpperCase()) : "Unknown"}<BR>\nAge: ${h?.age ?? "Unknown"}<BR>\nFingerprint: ${e(r.fingerprint)}<BR>\nPhysical Status: ${e(r.physStatus)}<BR>\nMental Status: ${e(r.mentalStatus)}<BR>`;
}
const crimes = (l: { crime: string; details: string }[]) => [l.map((c) => e(c.crime)).join(", ") || "None", l.map((c) => e(c.details)).join(", ") || "No details provided."];

export class RecordCabinet extends FilingCabinet {
  virgin = true;
  /** populate(): one paper per crew record, the first time it's opened */
  populate() {
    if (!this.virgin) return;
    const medical = this.isType("/obj/structure/filingcabinet/medical");
    for (const r of datacore) {
      const p = world.spawn<Paper>("/obj/item/paper", this);
      if (medical) {
        p.info = `<CENTER><B>Medical Record</B></CENTER><BR>${generalBlock(r)}<BR>\n<CENTER><B>Medical Data</B></CENTER><BR>\nBlood Type: ${e(r.bloodType)}<BR>\nDNA: ${e(r.dna)}<BR>\n<BR>\nMinor Disabilities: ${e(r.quirks.join(", ") || "None")}<BR>\nDetails: No minor disabilities have been declared.<BR>\n<BR>\nMajor Disabilities: None<BR>\nDetails: No major disabilities have been diagnosed.<BR>\n<BR>\nAllergies: None<BR>\nDetails: No allergies have been detected in this patient.<BR>\n<BR>\nCurrent Diseases: None (per disease info placed in log/comment section)<BR>\nDetails: No diseases have been diagnosed at the moment.<BR>\n<BR>\nImportant Notes:<BR>\n\t${e(r.medNotes)}<BR>\n<BR>\n<CENTER><B>Comments/Log</B></CENTER><BR></TT>`;
      } else {
        const [mi, miD] = crimes(r.minorCrimes);
        const [ma, maD] = crimes(r.majorCrimes);
        p.info = `<CENTER><B>Security Record</B></CENTER><BR>${generalBlock(r)}<BR>\n<CENTER><B>Security Data</B></CENTER><BR>\nCriminal Status: ${e(r.criminal)}<BR>\n<BR>\nMinor Crimes: ${mi}<BR>\nDetails: ${miD}<BR>\n<BR>\nMajor Crimes: ${ma}<BR>\nDetails: ${maD}<BR>\n<BR>\nImportant Notes:<BR>\n\t${e(r.secNotes)}<BR>\n<BR>\n<CENTER><B>Comments/Log</B></CENTER><BR></TT>`;
      }
      p.name = `paper - '${r.name}'`;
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
  const c = world.spawn<Paper & { targetCkey?: string | null; targetName?: string }>("/obj/item/paper/contract/employment", at);
  c.targetCkey = employee.ckey;
  c.targetName = employee.realName;
  c.name = `paper- ${employee.realName} employment contract`;
  c.info = `<center>Conditions of Employment</center><BR><BR><BR><BR>This Agreement is made and entered into as of the date of last signature below, by and between ${e(employee.realName)} (hereafter referred to as SLAVE), and Nanotrasen (hereafter referred to as the omnipresent and helpful watcher of humanity).<BR>WITNESSETH:<BR>WHEREAS, SLAVE is a natural born human or humanoid, possessing skills upon which he can aid the omnipresent and helpful watcher of humanity, who seeks employment in the omnipresent and helpful watcher of humanity.<BR>WHEREAS, the omnipresent and helpful watcher of humanity agrees to sporadically provide payment to SLAVE, in exchange for permanent servitude.<BR>NOW THEREFORE in consideration of the mutual covenants herein contained, and other good and valuable consideration, the parties hereto mutually agree as follows:<BR>In exchange for paltry payments, SLAVE agrees to work for the omnipresent and helpful watcher of humanity, for the remainder of his or her current and future lives.<BR>Further, SLAVE agrees to transfer ownership of his or her soul to the loyalty department of the omnipresent and helpful watcher of humanity.<BR>Should transfership of a soul not be possible, a lien shall be placed instead.<BR>Signed,<BR><i>${e(employee.realName)}</i>`;
  return c;
}

export class EmploymentCabinet extends FilingCabinet {
  override type = "/obj/structure/filingcabinet/employment";
  virgin = true;
  cooldown = false;
  /** fillCurrent(): a contract for everyone on the crew manifest */
  fillCurrent() {
    for (const r of datacore) {
      const h = personOf(r);
      if (h) employmentContract(this, h);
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

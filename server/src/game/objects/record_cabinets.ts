// Filing cabinets that fill themselves the first time they're opened: the security and medical record cabinets
// print every crew record, and the employment cabinet holds every crew member's employment contract (which a
// lawyer can use to win a soul back from a devil). From modules/paperwork/filingcabinet.dm and contract.dm.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { paperPlain } from "../util";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { FilingCabinet } from "./cabinets";
import { dataCore, findRecord, recordComments, recordPlain } from "../datacore";
import { Human } from "../mobs/human";

type Paper = Item & { info: string };

/** A field as printed: DM prints a list as "/list" and a missing field as nothing */
const text = recordPlain;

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
      const lines = [
        `{center}**${medical ? "Medical" : "Security"} Record**{/center}`,
        `Name: ${text(g.name)} ID: ${text(g.id)}`,
        `Gender: ${text(g.gender)}`,
        `Age: ${text(g.age)}`,
        `Fingerprint: ${text(g.fingerprint)}`,
        `Physical Status: ${text(g.p_stat)}`,
        `Mental Status: ${text(g.m_stat)}`,
        "",
      ];
      if (medical) {
        lines.push("{center}**Medical Data**{/center}", `Blood Type: ${text(f.blood_type)}`, `DNA: ${text(f.b_dna)}`, "");
        lines.push(`Minor Disabilities: ${text(f.mi_dis)}`, `Details: ${text(f.mi_dis_d)}`, "");
        lines.push(`Major Disabilities: ${text(f.ma_dis)}`, `Details: ${text(f.ma_dis_d)}`, "");
        lines.push(`Allergies: ${text(f.alg)}`, `Details: ${text(f.alg_d)}`, "");
        lines.push(`Current Diseases: ${text(f.cdi)} (per disease info placed in log/comment section)`, `Details: ${text(f.cdi_d)}`, "");
      } else {
        lines.push("{center}**Security Data**{/center}", `Criminal Status: ${text(f.criminal)}`, "");
        lines.push(`Minor Crimes: ${text(f.mi_crim)}`, `Details: ${text(f.mi_crim_d)}`, "");
        lines.push(`Major Crimes: ${text(f.ma_crim)}`, `Details: ${text(f.ma_crim_d)}`, "");
      }
      lines.push("Important Notes:", text(f.notes), "", "{center}**Comments/Log**{/center}", ...recordComments(R).map(recordPlain));
      p.info = lines.join("\n");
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
  c.info = `{center}Conditions of Employment{/center}\n\n\n\nThis Agreement is made and entered into as of the date of last signature below, by and between ${paperPlain(employee.realName)} (hereafter referred to as SLAVE), and Nanotrasen (hereafter referred to as the omnipresent and helpful watcher of humanity).\nWITNESSETH:\nWHEREAS, SLAVE is a natural born human or humanoid, possessing skills upon which he can aid the omnipresent and helpful watcher of humanity, who seeks employment in the omnipresent and helpful watcher of humanity.\nWHEREAS, the omnipresent and helpful watcher of humanity agrees to sporadically provide payment to SLAVE, in exchange for permanent servitude.\nNOW THEREFORE in consideration of the mutual covenants herein contained, and other good and valuable consideration, the parties hereto mutually agree as follows:\nIn exchange for paltry payments, SLAVE agrees to work for the omnipresent and helpful watcher of humanity, for the remainder of his or her current and future lives.\nFurther, SLAVE agrees to transfer ownership of his or her soul to the loyalty department of the omnipresent and helpful watcher of humanity.\nShould transfership of a soul not be possible, a lien shall be placed instead.\nSigned,\n*${paperPlain(employee.realName)}*`;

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
    this.addTimer(() => (this.cooldown = false), 10000);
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

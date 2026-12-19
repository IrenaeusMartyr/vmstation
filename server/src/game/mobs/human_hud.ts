// The security and medical HUD's part of a human's examine (examine.dm, from the HUD trait on) and the record links
// it leaves in chat, human.dm Topic()'s href_list["hud"] branch: the record's photos, the physical and mental
// status and a medical evaluation on a medical HUD; criminal status, the record, crimes and comments on a security HUD
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { world } from "../../engine/world";
import { Trait } from "../../engine/traits";
import { ACCESS } from "../access";
import { dataCore, findRecord, CriminalStatus, type DataRecord } from "../datacore";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { prompts } from "../input";
import { registerUI } from "../ui";
import { stationTimeTimestamp, strippedInput } from "../util";
import { Human } from "./human";
import { Living } from "./living";
import { Observer } from "./observer";

/** A chat link back into Topic(): the hud branch and its href_list keys */
const hudLink = (H: Human, hud: string, key: string, label: string) =>
  `<a href='#' data-action='ui' data-ui='humanhud' data-act='hud' data-p='${e(JSON.stringify({ src: H.id, hud, [key]: 1 }))}'>${label}</a>`;

/** canUseHUD(): mobility_flags & MOBILITY_USE */
const canUseHUD = (H: Human) => H.mobilityItem;

const PHYSICAL_STATUSES = ["Active", "Physically Unfit", "*Unconscious*", "*Deceased*", "Cancel"];
const MENTAL_STATUSES = ["Stable", "*Watch*", "*Unstable*", "*Insane*", "Cancel"];
const CRIMINAL_STATUSES = [CriminalStatus.None, CriminalStatus.Arrest, CriminalStatus.Incarcerated, CriminalStatus.Paroled, CriminalStatus.Discharged, "Cancel"];

// examine.dm: what the HUD shows of the person examined
world.events.on("humanExamineHud", (H: Human, user: Mob, out: string[], traitstring: string) => {
  const perpname = H.getFaceName(H.getIdName(""));
  const secHud = user instanceof Living && user.hasTrait(Trait.SecurityHud);
  const medHud = user instanceof Living && user.hasTrait(Trait.MedicalHud);
  if (perpname && (secHud || medHud)) {
    let R: DataRecord | null = findRecord("name", perpname, dataCore.general);
    if (R) out.push(`<span class='deptradio'>Rank:</span> ${e(String(R.fields.rank ?? ""))}\n${hudLink(H, "1", "photo_front", "[Front photo]")}${hudLink(H, "1", "photo_side", "[Side photo]")}`);
    if (medHud) {
      let cyberimpDetect = "";
      // every cyberimp is ORGAN_ROBOTIC
      for (const CI of H.internalOrgans()) {
        if (CI.isType("/obj/item/organ/cyberimp") && !(CI as typeof CI & { syndicateImplant?: boolean }).syndicateImplant) cyberimpDetect += `${e(H.name)} is modified with a ${e(CI.name)}.`;
      }
      if (cyberimpDetect) {
        out.push("Detected cybernetic modifications:");
        out.push(cyberimpDetect);
      }
      if (R) {
        out.push(hudLink(H, "m", "p_stat", `[${e(String(R.fields.p_stat))}]`));
        out.push(hudLink(H, "m", "m_stat", `[${e(String(R.fields.m_stat))}]`));
      }
      R = findRecord("name", perpname, dataCore.medical);
      if (R) out.push(`${hudLink(H, "m", "evaluation", "[Medical evaluation]")}<br>`);
      if (traitstring) out.push(`<span class='info'>Detected physiological traits:\n${e(traitstring)}`);
    }
    if (secHud) {
      // Fluff: Sechuds have eye-tracking technology and sets 'arrest' to people that the wearer looks and blinks at
      if (!user.stat && user !== H) {
        let criminal = "None";
        R = findRecord("name", perpname, dataCore.security);
        if (R) criminal = String(R.fields.criminal);
        out.push(`<span class='deptradio'>Criminal status:</span> ${hudLink(H, "s", "status", `[${e(criminal)}]`)}`);
        out.push(
          [
            `<span class='deptradio'>Security record:</span> ${hudLink(H, "s", "view", "[View]")}`,
            hudLink(H, "s", "add_crime", "[Add crime]"),
            hudLink(H, "s", "view_comment", "[View comment log]"),
            hudLink(H, "s", "add_comment", "[Add comment]"),
          ].join(""),
        );
      }
    }
  } else if (user instanceof Observer && traitstring) out.push(`<span class='info'><b>Traits:</b> ${e(traitstring)}</span>`);
});

/** The medical evaluation: injuries by limb, suffocation and poisoning */
function medicalEvaluation(target: Human, usr: Human) {
  if (!target.getBruteLoss() && !target.getFireLoss() && !target.getOxyLoss() && target.getToxLoss() < 20) {
    usr.toChat("<span class='notice'>No external injuries detected.</span><br>");
    return false;
  }
  let span = "notice";
  let status = "";
  if (target.getBruteLoss()) {
    usr.toChat("<b>Physical trauma analysis:</b>");
    for (const BP of target.bodyparts) {
      const brutedamage = BP.bruteDam;
      if (brutedamage > 0) [status, span] = ["received minor physical injuries.", "notice"];
      if (brutedamage > 20) [status, span] = ["been seriously damaged.", "danger"];
      if (brutedamage > 40) [status, span] = ["sustained major trauma!", "userdanger"];
      if (brutedamage) usr.toChat(`<span class='${span}'>${e(BP.name)} appears to have ${status}</span>`);
    }
  }
  if (target.getFireLoss()) {
    usr.toChat("<b>Analysis of skin burns:</b>");
    for (const BP of target.bodyparts) {
      const burndamage = BP.burnDam;
      if (burndamage > 0) [status, span] = ["signs of minor burns.", "notice"];
      if (burndamage > 20) [status, span] = ["serious burns.", "danger"];
      if (burndamage > 40) [status, span] = ["major burns!", "userdanger"];
      if (burndamage) usr.toChat(`<span class='${span}'>${e(BP.name)} appears to have ${status}</span>`);
    }
  }
  if (target.getOxyLoss()) usr.toChat("<span class='danger'>Patient has signs of suffocation, emergency treatment may be required!</span>");
  if (target.getToxLoss() > 20) usr.toChat("<span class='danger'>Gathered data is inconsistent with the analysis, possible cause: poisoning.</span>");
  return true;
}

/** text("Made by [] on [] [], []<BR>[]"): the comment's header and text */
function commentText(author: string, text: string) {
  const now = new Date();
  const day = `${now.toLocaleString("en-US", { month: "short" })} ${String(now.getDate()).padStart(2, "0")}`;
  return `Made by ${author} on ${stationTimeTimestamp(world.time)} ${day}, ${now.getFullYear() + 540}<BR>${text}`;
}

/** Topic(): href_list["hud"] */
async function hudTopic(H: Human, target: Human, href: Record<string, unknown>) {
  const perpname = target.getFaceName(target.getIdName(""));
  if (!H.hasTrait(Trait.SecurityHud) && !H.hasTrait(Trait.MedicalHud)) return;
  let R = findRecord("name", perpname, dataCore.general);
  if (href.photo_front || href.photo_side) {
    if (!R || !canUseHUD(H)) return;
    if (!H.hasTrait(Trait.SecurityHud) && !H.hasTrait(Trait.MedicalHud)) return;
    const P = href.photo_front ? R.fields.photo_front : R.fields.photo_side;
    P?.show(H);
    return;
  }

  if (href.hud === "m") {
    if (!H.hasTrait(Trait.MedicalHud)) return;
    if (href.evaluation && !medicalEvaluation(target, H)) return;
    // You require access from here on out
    const id = H.slots.wear_id;
    if (!id || !id.getAccess().includes(ACCESS.medical)) {
      H.toChat("<span class='warning'>ERROR: Invalid access</span>");
      return;
    }
    const field = href.p_stat ? "p_stat" : href.m_stat ? "m_stat" : null;
    if (!field) return;
    const healthStatus = await prompts.choose(H, field === "p_stat" ? "Medical HUD: Specify a new physical status for this person." : "Medical HUD: Specify a new mental status for this person.", field === "p_stat" ? PHYSICAL_STATUSES : MENTAL_STATUSES);
    if (!R || !canUseHUD(H) || !H.hasTrait(Trait.MedicalHud)) return;
    if (healthStatus && healthStatus !== "Cancel") R.fields[field] = healthStatus;
    return; // Medical HUD ends here
  }

  if (href.hud !== "s") return;
  if (!H.hasTrait(Trait.SecurityHud)) return;
  // Non-fluff: This allows sec to set people to arrest as they get disarmed or beaten
  if (H.stat || H === target) return;
  // Checks the user has security clearence before allowing them to change arrest status via hud
  let allowedAccess: string | null = null;
  const G = H.slots.glasses as (typeof H.slots.glasses & { emagged?: boolean }) | null;
  if (G?.isType("/obj/item/clothing/glasses/hud/security") && G.emagged) allowedAccess = "@%&ERROR_%$*";
  else if (H.slots.wear_id?.getAccess().includes(ACCESS.sec_doors)) allowedAccess = H.getAuthentificationName();
  if (!allowedAccess) {
    H.toChat("<span class='warning'>ERROR: Invalid access.</span>");
    return;
  }
  if (!perpname) {
    H.toChat("<span class='warning'>ERROR: Can not identify target.</span>");
    return;
  }
  R = findRecord("name", perpname, dataCore.security);
  if (!R) {
    H.toChat("<span class='warning'>ERROR: Unable to locate data core entry for target.</span>");
    return;
  }

  if (href.status) {
    const setcriminal = await prompts.choose(H, "Security HUD: Specify a new criminal status for this person.", CRIMINAL_STATUSES);
    if (setcriminal !== "Cancel") {
      if (!R || !canUseHUD(H) || !H.hasTrait(Trait.SecurityHud)) return;
      investigateLog(target, `${keyName(target)} has been set from ${R.fields.criminal} to ${setcriminal} by ${keyName(H)}.`, InvestigateSubject.Records);
      R.fields.criminal = (setcriminal ?? undefined) as CriminalStatus | undefined;
    }
    return;
  }

  if (href.view) {
    if (!canUseHUD(H) || !H.hasTrait(Trait.SecurityHud)) return;
    H.toChat(`<b>Name:</b> ${e(String(R.fields.name))}\t<b>Criminal Status:</b> ${e(String(R.fields.criminal))}`);
    H.toChat("<b>Minor Crimes:</b>");
    for (const c of R.fields.mi_crim ?? []) {
      H.toChat(`<b>Crime:</b> ${e(c.crimeName)}`);
      H.toChat(`<b>Details:</b> ${e(c.crimeDetails)}`);
      H.toChat(`Added by ${e(c.author)} at ${e(c.time)}`);
      H.toChat("----------");
      H.toChat("<b>Major Crimes:</b>");
    }
    for (const c of R.fields.ma_crim ?? []) {
      H.toChat(`<b>Crime:</b> ${e(c.crimeName)}`);
      H.toChat(`<b>Details:</b> ${e(c.crimeDetails)}`);
      H.toChat(`Added by ${e(c.author)} at ${e(c.time)}`);
      H.toChat("----------");
    }
    H.toChat(`<b>Notes:</b> ${R.fields.notes}`);
    return;
  }

  if (href.add_crime) {
    const kind = await prompts.alert(H, "What crime would you like to add?", "Security HUD", ["Minor Crime", "Major Crime", "Cancel"]);
    if (kind !== "Minor Crime" && kind !== "Major Crime") return;
    const word = kind === "Minor Crime" ? "minor" : "major";
    const t1 = strippedInput(await prompts.text(H, "Security HUD", `Please input ${word} crime names:`, 1024));
    const t2 = strippedInput(await prompts.text(H, "Security HUD", `Please input ${word} crime details:`, 1024));
    if (!R || !t1 || !t2 || !allowedAccess) return;
    if (!canUseHUD(H) || !H.hasTrait(Trait.SecurityHud)) return;
    const crime = dataCore.createCrimeEntry(t1, t2, allowedAccess, stationTimeTimestamp(world.time));
    if (kind === "Minor Crime") dataCore.addMinorCrime(R.fields.id, crime);
    else dataCore.addMajorCrime(R.fields.id, crime);
    investigateLog(target, `New ${kind}: <strong>${t1}</strong>: ${t2} | Added to ${e(R.fields.name ?? "")} by ${keyName(H)}`, InvestigateSubject.Records);
    if (kind === "Minor Crime") H.toChat("<span class='notice'>Successfully added a minor crime.</span>");
    else H.toChat("<span class='notice'>Successfully added a major crime.</span>");
    return;
  }

  if (href.view_comment) {
    if (!canUseHUD(H) || !H.hasTrait(Trait.SecurityHud)) return;
    H.toChat("<b>Comments/Log:</b>");
    for (let counter = 1; R.fields[`com_${counter}`]; counter++) {
      H.toChat(String(R.fields[`com_${counter}`]));
      H.toChat("----------");
    }
    return;
  }

  if (href.add_comment) {
    const t1 = strippedInput(await prompts.text(H, "Secure. records", "Add Comment:", 1024));
    if (!R || !t1 || !allowedAccess) return;
    if (!canUseHUD(H) || !H.hasTrait(Trait.SecurityHud)) return;
    let counter = 1;
    while (R.fields[`com_${counter}`]) counter++;
    R.fields[`com_${counter}`] = commentText(allowedAccess, t1);
    H.toChat("<span class='notice'>Successfully added comment.</span>");
  }
}

registerUI("humanhud", async (p, action, params) => {
  const usr = p.mob;
  const target = world.get(Number(params.src));
  if (action !== "hud" || !(usr instanceof Human) || !(target instanceof Human) || target.destroyed) return;
  await hudTopic(usr, target, params);
});

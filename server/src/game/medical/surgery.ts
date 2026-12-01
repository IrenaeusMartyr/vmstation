// Surgery! Ported (simplified) from modules/surgery. Use surgical drapes on someone lying down to pick a
// procedure for the body part you're aiming at, then follow the steps with the right tools.
// Operating tables are best, normal tables are ok, the floor is a bad idea, and awake patients squirm.
// The step framework follows surgery.dm, surgery_step.dm and organic_steps.dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Intent, Stat, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import type { Item } from "../../engine/item";
import { Human } from "../mobs/human";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, pick } from "../util";
import { namesFile } from "../strings";
import { organMenu } from "./organs";
import { researchedDesignIds } from "../research/research";
import { Slime } from "../mobs/slime";
import { dismember } from "../mobs/limbs";
import { diseasesOf } from "../disease/disease";
import { findGhost, Paddles } from "./medical";
import { getOrgan, setOrganLoss, adjustOrganLoss } from "./organs";
import { messageAdmins } from "../announce";
import { StunBaton, EnergyGun } from "../combat/weapons";
import { Bodypart, attachLimb } from "../mobs/limbs";
import { removeEmbeddedFromLimb } from "../mobs/embedding";
import { zombieInfect } from "../mobs/zombies";
import { station as researchStation } from "../research/research";

interface Step {
  name: string;
  /** Tool type paths that work, with their success chance (the original implements_step list) */
  tools: Record<string, number>;
  /** Deciseconds */
  time: number;
  begin: string;
  /** return false to stay on this step (a repeatable step, like extracting slime cores one by one) */
  success(target: Human, user: Mob, zone: string, tool: Item, choice?: string): string | void | false;
  /** extra tool restriction beyond the implements list (tool_check) */
  toolCheck?(tool: Item): boolean;
  fail?: string;
  /** a failure with its own consequences, instead of the default slip */
  failure?(target: Human, user: Mob): void;
  /** chems_needed: reagents the patient must have in them for the step to work */
  chems?: string[];
  /** require_all_chems = FALSE: any one of them will do */
  anyChem?: boolean;
  /** preop extras, like telling the ghost to get back in */
  preop?(target: Human, user: Mob): void;
  /** accept_hand: an empty hand does it (pulling things out) */
  acceptHand?: boolean;
}

/** experimental_dissection.dm: what a body is worth to science */
const BASE_HUMAN_REWARD = 500;
const dissected = new WeakMap<Atom, Set<string>>();
function dissectionValue(target: Human, multiplier: number) {
  let cost = BASE_HUMAN_REWARD;
  const sp = target.speciesId;
  if (sp === "abductor") cost = BASE_HUMAN_REWARD * 4;
  else if (sp.includes("golem") || sp === "zombie" || sp === "memezombies") cost = BASE_HUMAN_REWARD * 3;
  else if (["jelly", "slime", "lum", "stargazer", "pod"].includes(sp)) cost = BASE_HUMAN_REWARD * 2;
  // no double dipping: what earlier dissections already got
  let already = 0;
  for (const [name, mult] of DISSECTION_TIERS) if (dissected.get(target)?.has(name)) already = Math.max(already, mult) - 1;
  return cost * multiplier - already * cost;
}
/** [name, value multiplier, design, replaced by] */
const DISSECTION_TIERS: [string, number, string | undefined, string | undefined][] = [
  ["Dissection", 1, undefined, "surgery_adv_dissection"],
  ["Thorough Dissection", 2, "surgery_adv_dissection", "surgery_exp_dissection"],
  ["Experimental Dissection", 5, "surgery_exp_dissection", "surgery_ext_dissection"],
  ["Extraterrestrial Dissection", 10, "surgery_ext_dissection", undefined],
];

interface Procedure {
  id: string;
  name: string;
  /** /datum/surgery/advanced: only offered once the station has researched this design id */
  design?: string;
  /** who it's for: humans lying down (default), or dead slimes (core removal) */
  targets?: "slime";
  /** the surgeon picks one of these when starting (gender reassignment's input prompt) */
  choices?: string[];
  /** ask the surgeon for free text when starting (brainwashing's objective), passed to steps as the choice */
  textPrompt?: string;
  /** can_start: extra conditions on the patient */
  canStart?(target: Human): boolean;
  /** replaced_by: not offered once the station has this better version's design */
  replacedBy?: string;
  zones: string[];
  steps: Step[];
}

const SCALPEL = { "/obj/item/scalpel": 100, "/obj/item/melee/transforming/energy/sword": 75, "/obj/item/kitchen/knife": 65, "/obj/item/shard": 45 };
const HEMOSTAT = { "/obj/item/hemostat": 100, "/obj/item/wirecutters": 60, "/obj/item/stack/cable_coil": 15 };
const RETRACTOR = { "/obj/item/retractor": 100, "/obj/item/screwdriver": 45, "/obj/item/wirecutters": 35 };
const CAUTERY = { "/obj/item/cautery": 100, "/obj/item/gun/energy/laser": 90, "/obj/item/weldingtool": 70, "/obj/item/lighter": 45, "/obj/item/match": 20 };
const SAW = { "/obj/item/circular_saw": 100, "/obj/item/melee/transforming/energy/sword": 75, "/obj/item/hatchet": 35, "/obj/item/kitchen/knife/butcher": 25 };

const incise: Step = { name: "make an incision", tools: SCALPEL, time: 16, begin: "begins to make an incision in", success: () => {} };
const clamp: Step = { name: "clamp bleeders", tools: HEMOSTAT, time: 24, begin: "begins to clamp the bleeders in", success: () => {} };
const retract: Step = { name: "retract skin", tools: RETRACTOR, time: 24, begin: "begins to retract the skin of", success: () => {} };
const saw: Step = { name: "saw through bone", tools: SAW, time: 54, begin: "begins to saw through the bone of", success: (t) => void t.adjustBruteLoss(10) };
const close: Step = { name: "close incision", tools: CAUTERY, time: 24, begin: "begins to mend the incision in", success: () => {} };

/** lobotomize: what hopefully-not-important part of the brain gets cut off */
function lobotomySideEffect(t: Human, roll: number) {
  const base = ["/datum/brain_trauma/mild", "/datum/brain_trauma/severe", "/datum/brain_trauma/special"][roll - 1];
  if (base) world.events.emit("gainTraumaType", t, base, 4);
}

const LIMB_ZONES = ["r_arm", "l_arm", "l_leg", "r_leg", "head"];
const ZONE_NAME: Record<string, string> = { r_arm: "right arm", l_arm: "left arm", l_leg: "left leg", r_leg: "right leg", head: "head", chest: "chest", groin: "groin", eyes: "eyes", mouth: "mouth" };

const PROCEDURES: Procedure[] = [
  // amputation.dm
  {
    id: "amputation",
    name: "Amputation",
    zones: LIMB_ZONES,
    steps: [incise, clamp, retract, saw, clamp, {
      name: "sever limb",
      tools: { "/obj/item/scalpel": 100, "/obj/item/circular_saw": 100, "/obj/item/melee/arm_blade": 80, "/obj/item/twohanded/fireaxe": 50, "/obj/item/hatchet": 40, "/obj/item/kitchen/knife/butcher": 25 },
      time: 64,
      begin: "begins to sever",
      success: (t, _u, zone) => {
        dismember(t, zone, "surgically removed");
        return `severs ${t.name}'s ${ZONE_NAME[zone] ?? zone}`;
      },
    }],
  },
  // cavity_implant.dm: anything small enough goes in (or comes back out of) the chest cavity
  {
    id: "cavity_implant",
    name: "Cavity implant",
    zones: ["chest"],
    steps: [incise, clamp, retract, incise, {
      name: "implant item",
      tools: { "/obj/item": 100 },
      toolCheck: (tool) => !tool.isType("/obj/item/cautery") && !tool.isType("/obj/item/gun/energy/laser") && !(tool.heat > 0),
      time: 32,
      begin: "begins to work on the cavity in",
      success: (t, user, _zone, tool) => {
        const h = t as Human & { cavityItem?: Item | null };
        if (h.cavityItem || tool.wClass > 3 || tool.isType("/obj/item/organ")) {
          user.toChat(`<span class='warning'>You can't seem to fit ${escapeHtml(tool.name)} in ${escapeHtml(t.name)}'s chest!</span>`);
          return false;
        }
        user.unequip(tool, true);
        tool.forceMove(t);
        h.cavityItem = tool;
        return `stuffs ${tool.wClass > 2 ? escapeHtml(tool.name) : "something"} into ${escapeHtml(t.name)}'s chest`;
      },
    }, close],
  },
  // core_removal.dm: dead slimes give up their cores one at a time
  {
    id: "core_removal",
    name: "Core removal",
    targets: "slime",
    zones: ["chest", "head", "l_arm", "r_arm", "l_leg", "r_leg", "groin"],
    steps: [incise, {
      name: "extract core",
      tools: { "/obj/item/hemostat": 100, "/obj/item/crowbar": 100 },
      time: 16,
      begin: "begins to extract a core from",
      success: (t, user) => {
        const s = t as unknown as Slime;
        if (s.cores <= 0) {
          user.toChat(`<span class='warning'>There aren't any cores left in ${escapeHtml(s.name)}!</span>`);
          return "it has no cores left";
        }
        s.cores--;
        world.spawn(s.coretype, s.getTurf());
        user.toChat(`<span class='notice'>You successfully extract a core from ${escapeHtml(s.name)}. ${s.cores} core${s.cores === 1 ? "" : "s"} remaining.</span>`);
        if (s.cores > 0) return false;
        s.iconState = `${s.colour} baby slime dead-nocore`;
        return "the last core is out";
      },
    }],
  },
  // dental_implant.dm: a pill wedged in a tooth, burst it with an action button
  {
    id: "dental_implant",
    name: "Dental implant",
    zones: ["mouth"],
    steps: [{ name: "drill", tools: { "/obj/item/surgicaldrill": 100, "/obj/item/screwdriver": 45, "/obj/item/pen": 25 }, time: 30, begin: "begins to drill into", success: () => {} }, {
      name: "insert pill",
      tools: { "/obj/item/reagent_containers/pill": 100 },
      time: 16,
      begin: "begins to wedge a pill in",
      success: (t, user, _zone, tool) => {
        user.unequip(tool, true);
        tool.forceMove(t);
        const id = `pill_${tool.id}`;
        t.actions.push({ id, name: `Activate ${tool.name}`, icon: tool.icon, state: tool.iconState, use: (m) => {
          m.toChat(`<span class='caution'>You grit your teeth and burst the implanted ${escapeHtml(tool.name)}!</span>`);
          log(LogCategory.Attack, `${m.ckey}/${m.name} swallowed an implanted pill`);
          const r = (tool as Item & { reagents?: { transferTo(dest: unknown, amount: number, mult?: number, method?: number): void; total: number } }).reagents;
          if (r && (m as Human).reagents) r.transferTo((m as Human).reagents, r.total, 1, 1);
          tool.qdel();
          m.actions = m.actions.filter((a) => a.id !== id);
          m.updateHud();
        } });
        t.updateHud();
        return `wedges ${escapeHtml(tool.name)} into ${escapeHtml(t.name)}'s mouth`;
      },
    }],
  },
  // eye_surgery.dm
  {
    id: "eye_surgery",
    name: "Eye surgery",
    zones: ["eyes"],
    steps: [incise, retract, clamp, {
      name: "fix eyes",
      tools: { "/obj/item/hemostat": 100, "/obj/item/screwdriver": 45, "/obj/item/pen": 25 },
      time: 64,
      begin: "begins to fix the eyes of",
      success: (t) => {
        // cure_blind(EYE_DAMAGE), cure_nearsighted(EYE_DAMAGE), and a blur that fades
        setOrganLoss(t, "eye_sight", 0);
        t.eyeBlind = 0;
        t.eyeBlurry = Math.max(t.eyeBlurry, 35);
        world.events.emit("eyesFixed", t);
        return "the eyes are fixed";
      },
      failure: (t, user) => {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} accidentally stabs ${escapeHtml(t.name)} right in the brain!</span>`);
        t.adjustBrainLoss(70);
      },
    }, close],
  },
  // gender_reassignment.dm
  {
    id: "gender_reassignment",
    name: "Gender reassignment",
    zones: ["groin"],
    choices: ["Male", "Female", "None"],
    steps: [incise, clamp, {
      name: "reshape genitals",
      tools: { "/obj/item/scalpel": 100, "/obj/item/hatchet": 50, "/obj/item/wirecutters": 35 },
      time: 64,
      begin: "begins to reshape the genitals of",
      success: (t, _user, _zone, _tool, choice) => {
        const g = choice === "Male" ? "male" : choice === "Female" ? "female" : "plural";
        t.gender = g as Human["gender"];
        t.updateIcon();
        return g === "male" ? `has made a man of ${escapeHtml(t.name)}` : g === "female" ? `has made a woman of ${escapeHtml(t.name)}` : `has removed ${escapeHtml(t.name)}'s genitals`;
      },
      failure: (t, user) => {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} accidentally mutilates ${escapeHtml(t.name)}'s genitals beyond the point of recognition!</span>`);
        t.gender = "plural";
        t.updateIcon();
      },
    }, close],
  },
  // surgery/advanced/lobotomy.dm
  {
    id: "lobotomy",
    name: "Lobotomy",
    design: "surgery_lobotomy",
    zones: ["head"],
    steps: [incise, retract, saw, clamp, {
      name: "perform lobotomy",
      tools: { "/obj/item/scalpel": 85, "/obj/item/melee/transforming/energy/sword": 55, "/obj/item/kitchen/knife": 35, "/obj/item/shard": 25 },
      time: 100,
      begin: "begins to perform a lobotomy on",
      // cure_all_traumas(TRAUMA_RESILIENCE_LOBOTOMY), and a 3 in 4 chance of a magic-resilience trauma in return
      success: (t) => {
        world.events.emit("cureTraumas", t, 3);
        lobotomySideEffect(t, Math.floor(Math.random() * 4) + 1);
        return "the lobotomy is complete";
      },
      failure: (t, user) => {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} removes the wrong part, causing more damage!</span>`);
        t.adjustBrainLoss(80);
        lobotomySideEffect(t, Math.floor(Math.random() * 3) + 1);
      },
    }, close],
  },
  // coronary_bypass.dm: a badly damaged (or failed) heart gets a graft, once
  {
    id: "coronary_bypass",
    name: "Coronary bypass",
    zones: ["chest"],
    canStart: (t) => {
      const heart = getOrgan(t, "heart");
      return !!heart && heart.damage > 60 && !heart.operated;
    },
    steps: [incise, retract, saw, clamp, {
      name: "incise heart",
      tools: { "/obj/item/scalpel": 90, "/obj/item/melee/transforming/energy/sword": 45, "/obj/item/kitchen/knife": 45, "/obj/item/shard": 25 },
      time: 16,
      begin: "begins to make an incision in the heart of",
      // there is no bleeding yet, so the blood loss is brute damage
      success: (t) => {
        t.adjustBruteLoss(10);
        return `blood pools around the incision in ${escapeHtml(t.name)}'s heart`;
      },
      failure: (t, user) => {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} screws up, causing blood to spurt out of ${escapeHtml(t.name)}'s chest!</span>`);
        adjustOrganLoss(t, "heart", 10);
        t.adjustBruteLoss(10);
      },
    }, {
      name: "graft coronary bypass",
      tools: { "/obj/item/hemostat": 90, "/obj/item/wirecutters": 35, "/obj/item/stack/packageWrap": 15, "/obj/item/stack/cable_coil": 5 },
      time: 90,
      begin: "begins to graft something onto the heart of",
      success: (t) => {
        setOrganLoss(t, "heart", 60);
        const heart = getOrgan(t, "heart");
        if (heart) heart.operated = true;
        return "the bypass is grafted";
      },
      failure: (t, user) => {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} screws up, causing blood to spurt out of ${escapeHtml(t.name)}'s chest profusely!</span>`);
        adjustOrganLoss(t, "heart", 20);
        t.adjustBruteLoss(15);
      },
    }, close],
  },
  // lobectomy.dm (not to be confused with lobotomy): cut out the worst lobe of damaged lungs, once
  {
    id: "lobectomy",
    name: "Lobectomy",
    zones: ["chest"],
    canStart: (t) => {
      const lungs = getOrgan(t, "lungs");
      return !!lungs && lungs.damage > 60 && !lungs.operated;
    },
    steps: [incise, retract, saw, clamp, {
      name: "excise damaged lung node",
      tools: { "/obj/item/scalpel": 95, "/obj/item/melee/transforming/energy/sword": 65, "/obj/item/kitchen/knife": 45, "/obj/item/shard": 35 },
      time: 42,
      begin: "begins to make an incision in the lungs of",
      success: (t) => {
        const lungs = getOrgan(t, "lungs");
        if (lungs) lungs.operated = true;
        setOrganLoss(t, "lungs", 60);
        return `${escapeHtml(t.name)}'s most damaged lobe is excised`;
      },
      failure: (t, user) => {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} screws up!</span>`);
        t.losebreath += 4;
        adjustOrganLoss(t, "lungs", 10);
      },
    }, close],
  },
  // surgery/advanced/pacification.dm
  {
    id: "pacify",
    name: "Pacification",
    design: "surgery_pacify",
    zones: ["head"],
    canStart: hasBrain,
    steps: [incise, retract, saw, clamp, {
      name: "rewire brain",
      tools: { "/obj/item/hemostat": 100, "/obj/item/screwdriver": 35, "/obj/item/pen": 15 },
      time: 40,
      begin: "begins to fix the brain of",
      success: (t) => {
        world.events.emit("gainTrauma", t, "/datum/brain_trauma/severe/pacifism", 3);
        return `${escapeHtml(t.name)} is neurologically pacified`;
      },
      failure: (t, user) => {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} screws up, causing brain damage!</span>`);
        world.events.emit("gainTraumaType", t, "/datum/brain_trauma/severe", 3);
      },
    }, close],
  },
  // surgery/advanced/revival.dm: a dead body with a brain, shocked back to life no matter how long ago it died
  // necrotic_revival.dm: grow a romerol tumour on a brain (zombie powder or rezadone needed)
  {
    id: "necrotic_revival",
    name: "Necrotic Revival",
    design: "surgery_zombie",
    zones: ["head"],
    canStart: (t) => !getOrgan(t, "zombie_infection"),
    steps: [incise, retract, saw, clamp, {
      name: "start bionecrosis",
      tools: { "/obj/item/reagent_containers/syringe": 100, "/obj/item/pen": 30 },
      time: 50,
      chems: ["/datum/reagent/toxin/zombiepowder", "/datum/reagent/medicine/rezadone"],
      anyChem: true,
      begin: "begins to grow a romerol tumor on the brain of",
      success: (t) => {
        if (!getOrgan(t, "zombie_infection")) zombieInfect(t);
        return "successfully growing a romerol tumor on the brain";
      },
    }, close],
  },
  ...buildDissections(),
  {
    id: "revival",
    name: "Revival",
    design: "surgery_revival",
    zones: ["head"],
    canStart: (t) => t.stat === Stat.Dead && !t.suiciding && !t.husked && hasBrain(t),
    steps: [incise, retract, saw, clamp, incise, {
      name: "shock body",
      tools: { "/obj/item/twohanded/shockpaddles": 100, "/obj/item/melee/baton": 75, "/obj/item/gun/energy": 60 },
      toolCheck: (tool) => {
        if (tool instanceof Paddles) return !!tool.unit?.cell && tool.unit.cell.charge >= 1000 && !tool.busy && Date.now() >= tool.unit.cooldown;
        if (tool instanceof StunBaton) return !!tool.status;
        if (tool instanceof EnergyGun) return /electrode|disabler|taser/.test(tool.current() ?? "");
        return true;
      },
      time: 120,
      begin: "prepares to shock the brain of",
      preop: (t) => {
        const ghost = findGhost(t);
        if (!ghost) return;
        ghost.toChat("<span class='ghostalert'>Someone is trying to zap your brain. Re-enter your corpse if you want to be revived!</span>");
        ghost.notify("Revival", "Someone is trying to zap your brain. Re-enter your corpse!");
      },
      success: (t) => {
        t.playSound("sound/magic/lightningbolt.ogg", 50, true);
        t.adjustOxyLoss(-50);
        t.updateHealth();
        if (t.health > -100 && t.revive(false)) {
          t.visibleMessage(`...${escapeHtml(t.name)} wakes up, alive and aware!`);
          t.emote("gasp", false);
          t.adjustBrainLoss(50); // mad science
          return `${escapeHtml(t.name)} is alive`;
        }
        t.visibleMessage(`...${escapeHtml(t.name)} convulses, then lies still.`);
        return false;
      },
      failure: (t, user) => {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} sends a powerful shock to ${escapeHtml(t.name)}'s brain, but nothing happens.</span>`);
        t.playSound("sound/magic/lightningbolt.ogg", 50, true);
        t.adjustBrainLoss(15);
      },
    }, close],
  },
  // surgery/advanced/brainwashing.dm: imprints an objective that only a mindshield can clear
  {
    id: "brainwashing",
    name: "Brainwashing",
    design: "surgery_brainwashing",
    zones: ["head"],
    canStart: hasBrain,
    textPrompt: "Choose the objective to imprint on your victim's brain.",
    steps: [incise, retract, saw, clamp, {
      name: "brainwash",
      tools: { "/obj/item/hemostat": 85, "/obj/item/wirecutters": 50, "/obj/item/stack/packageWrap": 35, "/obj/item/stack/cable_coil": 15 },
      time: 200,
      begin: "begins to fix the brain of",
      success: (t, user, _zone, _tool, objective) => {
        if (!t.ckey) {
          user.toChat(`<span class='warning'>${escapeHtml(t.name)} doesn't respond to the brainwashing, as if they lacked a mind...</span>`);
          return "nothing happens";
        }
        if (t.hasTrait(Trait.Mindshield)) {
          user.toChat("<span class='warning'>You hear a faint buzzing from a device inside their brain, and the brainwashing is erased.</span>");
          return "nothing happens";
        }
        (t as Human & { cloneDirective?: string }).cloneDirective = objective;
        t.toChat(`<span class='userdanger'>A new compulsion fills your mind... you feel forced to obey it!</span><br><span style='color:#ff00ff;font-size:1.3em;font-weight:bold'>${escapeHtml(objective ?? "")}</span>`);
        t.client?.notify("Brainwashed", objective ?? "");
        log(LogCategory.Game, `${user.ckey}/${user.name} surgically brainwashed ${t.ckey}/${t.realName} with the objective '${objective}'`);
        messageAdmins(`${user.ckey} surgically brainwashed ${t.ckey} with the objective '${objective}'.`);
        return `${escapeHtml(t.name)}'s brain is fixed`;
      },
      failure: (t, user) => {
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} screws up, causing brain damage!</span>`);
        t.adjustBrainLoss(40);
      },
    }, close],
  },
  // surgery/advanced/viral_bonding.dm: the patient keeps the virus but stops suffering from it
  {
    id: "viral_bonding",
    name: "Viral bonding",
    design: "surgery_viral_bond",
    zones: ["chest"],
    canStart: (t) => diseasesOf(t).length > 0,
    steps: [incise, retract, clamp, incise, {
      name: "viral bond",
      tools: { "/obj/item/cautery": 100, "/obj/item/weldingtool": 50, "/obj/item": 30 },
      toolCheck: (tool) => tool.isType("/obj/item/cautery") || tool.heat > 0,
      chems: ["/datum/reagent/medicine/spaceacillin", "/datum/reagent/consumable/virus_food", "/datum/reagent/toxin/formaldehyde"],
      time: 100,
      begin: "starts heating the bone marrow of",
      success: (t) => {
        for (const inf of diseasesOf(t)) inf.carrier = true;
        return `${escapeHtml(t.name)}'s bone marrow begins pulsing slowly`;
      },
    }, close],
  },
  // healing.dm
  {
    id: "tend_brute",
    name: "Tend Wounds (Brute)",
    zones: ["chest"],
    steps: [incise, retract, { name: "repair bruises", tools: HEMOSTAT, time: 25, begin: "begins to patch up the bruises on", success: (t) => void t.adjustBruteLoss(-25) }, close],
  },
  {
    id: "tend_burn",
    name: "Tend Wounds (Burn)",
    zones: ["chest"],
    steps: [incise, retract, { name: "treat burns", tools: HEMOSTAT, time: 25, begin: "begins to treat the burns on", success: (t) => void t.adjustFireLoss(-25) }, close],
  },
  // brain_surgery.dm
  {
    id: "brain",
    name: "Brain Surgery",
    zones: ["head"],
    steps: [incise, retract, saw, clamp, {
      name: "fix brain",
      tools: HEMOSTAT,
      time: 120,
      begin: "begins to fix the brain of",
      // Also clears hypnosis and emagged clone pod directives, like curing a brain trauma in the original
      success: (t) => {
        t.adjustBrainLoss(-60);
        // brain_surgery.dm: cure_all_traumas(TRAUMA_RESILIENCE_SURGERY)
        world.events.emit("cureTraumas", t, 2);
        const tt = t as Human & { hypnosis?: string; cloneDirective?: string; hypnoTrance?: number };
        if (tt.hypnosis || tt.cloneDirective) t.toChat("<span class='notice'>The words burned into your mind fade away. You are free.</span>");
        tt.hypnosis = undefined;
        tt.cloneDirective = undefined;
        tt.hypnoTrance = 0;
      },
      fail: "accidentally pokes the brain",
    }, close],
  },
  // implant_removal.dm
  {
    id: "implant_removal",
    name: "Implant Removal",
    zones: ["chest"],
    steps: [incise, clamp, retract, {
      name: "extract implant",
      tools: HEMOSTAT,
      time: 64,
      begin: "begins to dig around for implants in",
      success: (t) => {
        // Xeno embryos come out this way too (antag/xeno.ts listens)
        const found: { found: boolean; text?: string } = { found: false };
        world.events.emit("surgeryImplantRemoval", t, found);
        if (found.found) return found.text ?? "and pulls out a wriggling alien embryo";
        return "but there's nothing in there";
      },
    }, close],
  },
  // remove_embedded_object.dm: cut in and pull out whatever's stuck in the limb
  {
    id: "embedded_removal",
    name: "Removal of embedded objects",
    zones: ["r_arm", "l_arm", "r_leg", "l_leg", "chest", "head"],
    steps: [incise, {
      name: "remove embedded objects",
      tools: {},
      acceptHand: true,
      time: 32,
      begin: "looks for objects embedded in",
      success: (t, _user, zone) => {
        const n = removeEmbeddedFromLimb(t, zone);
        return n ? `and removes ${n} objects` : "but finds no objects embedded there";
      },
    }],
  },
  // organ_manipulation.dm
  {
    id: "organs",
    name: "Organ Manipulation",
    zones: ["chest", "head"],
    steps: [incise, retract, saw, clamp, {
      name: "manipulate organs",
      tools: { "/obj/item/hemostat": 100, "/obj/item/crowbar": 55 },
      time: 32,
      begin: "starts poking around inside",
      // You pick what to take out (or put in, with the organ in your other hand... active hand, its fine) in a menu
      success: (t, user, zone) => void organMenu(user, t, zone),
    }, close],
  },
  ...(["l_arm", "r_arm", "l_leg", "r_leg", "head"] as const).map((limb): Procedure => ({
    id: `attach_${limb}`,
    name: `Limb Attachment (${limb.replace("_", " ")})`,
    zones: [limb],
    steps: [{
      name: "attach limb",
      tools: { [`/obj/item/bodypart/${limb}`]: 100 },
      time: 32,
      begin: "starts attaching a limb to",
      success: (t, user) => {
        const part = user.getActiveHeld();
        if (!(part instanceof Bodypart) || !attachLimb(t, part, user)) return "but there's nothing to attach it to";
      },
    }, close],
  })),
  // lipoplasty.dm
  {
    id: "lipoplasty",
    name: "Lipoplasty",
    zones: ["chest"],
    steps: [incise, { name: "cut excess fat", tools: SAW, time: 64, begin: "begins to cut away the excess fat of", success: () => {} }, {
      name: "remove fat",
      tools: RETRACTOR,
      time: 32,
      begin: "begins to extract the loose fat from",
      success: (t) => {
        if (t.nutrition < 300) return "but they're already skinny";
        t.nutrition = 300;
        world.spawn("/obj/item/reagent_containers/food/snacks/meat/slab/human", t.getTurf());
      },
    }, close],
  },
  // plastic_surgery.dm
  {
    id: "plastic",
    name: "Plastic Surgery",
    zones: ["head"],
    steps: [incise, retract, {
      name: "reshape face",
      tools: SCALPEL,
      time: 64,
      begin: "begins to alter the appearance of",
      success: (t) => {
        const first = t.gender === "female" ? namesFile("first_female") : namesFile("first_male");
        t.realName = t.name = `${pick(first)} ${pick(namesFile("last"))}`;
        t.toChat(`<span class='notice'>Your face feels different. You are now ${escapeHtml(t.realName)}.</span>`);
      },
    }, close],
  },
];

interface Operation {
  proc: Procedure;
  zone: string;
  step: number;
  busy: boolean;
  choice?: string;
}

const operations = new WeakMap<Human, Map<string, Operation>>();

/** How good the surface is. Tg's get_location_modifier */
function surfaceModifier(t: Human) {
  const turf = t.getTurf();
  if (!turf) return 0.5;
  if (turf.contents.some((c) => c.isType("/obj/structure/table/optable"))) return 1;
  if (turf.contents.some((c) => c.isType("/obj/structure/table"))) return 0.8;
  if (turf.contents.some((c) => c.isType("/obj/structure/bed"))) return 0.7;
  return 0.5;
}

function hasBrain(t: Human) {
  return !!getOrgan(t, "brain");
}

function canOperateOn(t: Atom | undefined): t is Human {
  if (t instanceof Slime) return t.stat === Stat.Dead; // core removal: lying_required = FALSE
  return t instanceof Human && t.lying;
}
// Dissections for every tier (a function declaration, so PROCEDURES can call it above)
function buildDissections(): Procedure[] {
  return DISSECTION_TIERS.map(([name, mult, design, replacedBy]) => ({
    id: `dissection_${mult}`,
    name,
    design,
    replacedBy,
    zones: ["chest"],
    canStart: (t: Human) => t.stat === Stat.Dead && !dissected.get(t)?.has(name),
    steps: [incise, retract, clamp, {
      name: "dissection",
      tools: { "/obj/item/scalpel/augment": 75, "/obj/item/scalpel/advanced": 60, "/obj/item/scalpel": 45, "/obj/item/kitchen/knife": 20, "/obj/item/shard": 10 },
      time: 125,
      begin: "starts dissecting",
      success: (t: Human, user: Mob) => {
        const points = dissectionValue(t, mult);
        researchStation.points += points;
        t.applyDamage(80, "brute", "chest");
        let set = dissected.get(t);
        if (!set) dissected.set(t, (set = new Set()));
        set.add(name);
        user.toChat(`<span class='notice'>You dissect ${escapeHtml(t.name)}, and add your ${points} points worth of discoveries to the research database!</span>`);
        return `discovering ${points} points of data`;
      },
      failure: (t: Human, user: Mob) => {
        user.visibleMessage(`${escapeHtml(user.name)} dissects ${escapeHtml(t.name)}!`, `<span class='notice'>You dissect ${escapeHtml(t.name)}, but do not find anything particularly interesting.</span>`);
        researchStation.points += Math.round(dissectionValue(t, mult) * 0.01);
        t.applyDamage(80, "brute", "chest");
      },
    }, clamp, close],
  }));
}
const procedureFits = (p: Procedure, t: Atom) => (p.targets === "slime") === (t instanceof Slime) && (!p.canStart || p.canStart(t as Human));

function chemCheck(target: Human, step: Step) {
  if (!step.chems?.length) return true;
  const has = (r: string) => !!target.reagents?.has(r);
  return step.anyChem ? step.chems.some(has) : step.chems.every(has);
}

function toolChance(item: Item | null, step: Step): number {
  if (!item) return step.acceptHand ? 100 : 0;
  if (step.toolCheck && !step.toolCheck(item)) return 0;
  for (const [path, chance] of Object.entries(step.tools)) if (item.isType(path)) return chance;
  return 0;
}

async function doStep(user: Mob, target: Human, op: Operation, item: Item | null) {
  const step = op.proc.steps[op.step];
  const base = toolChance(item, step);
  if (!base) return false;
  op.busy = true;
  user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${step.begin} ${escapeHtml(target.name)}'s ${op.zone}.</span>`);
  step.preop?.(target, user);
  const ok = await user.doAfter(step.time, target);
  op.busy = false;
  if (!ok) return true;
  // awake patients wriggle. painkillers/sleeping/crit make it easy
  const awake = target.stat === Stat.Conscious && !target.reagents?.has("/datum/reagent/medicine/morphine");
  const chance = base * surfaceModifier(target) * (awake ? 0.8 : 1);
  // one roll; a step whose chems are missing fails even on a good roll
  const landed = prob(chance) && chemCheck(target, step);
  if (!landed && step.failure) {
    step.failure(target, user);
    return true;
  }
  if (!landed) {
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} ${step.fail ?? "screws up"}, hurting ${escapeHtml(target.name)}!</span>`);
    target.adjustBruteLoss(5);
    if (awake) target.emote("scream", false);
    return true;
  }
  const note = step.success(target, user, op.zone, item as Item, op.choice);
  if (note === false) return true;
  user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} succeeds: ${step.name}${note ? `, ${note}` : ""}.</span>`);
  op.step++;
  if (op.step >= op.proc.steps.length) {
    operations.get(target)?.delete(op.zone);
    user.toChat(`<span class='notice'>${escapeHtml(op.proc.name)} complete.</span>`);
    log(LogCategory.Attack, `${user.ckey}/${user.name} finished ${op.proc.name} on ${target.ckey ?? "npc"}/${target.realName}`);
  } else user.toChat(`<span class='notice'>Next: ${op.proc.steps[op.step].name}.</span>`);
  return true;
}

// Surgery eats clicks on lying people with surgical tools on help intent
world.events.on("preClick", (user: Mob, target: Atom, pre: { handled: boolean }) => {
  if (!canOperateOn(target) || user.intent !== Intent.Help || !user.adjacent(target)) return;
  const item = user.getActiveHeld();
  // precise zones (eyes, mouth) have their own procedures; anything else on them counts as the head
  const precise = user.zoneSelected;
  const zone = (precise === "eyes" || precise === "mouth") && !PROCEDURES.some((p) => p.zones.includes(precise)) ? "head" : precise;
  const ops = operations.get(target);
  const op = ops?.get(zone);
  if (!item) {
    // a bare-hand step (accept_hand)
    if (op && !op.busy && op.proc.steps[op.step].acceptHand) {
      pre.handled = true;
      void doStep(user, target, op, null);
    }
    return;
  }
  if (item.isType("/obj/item/surgical_drapes")) {
    pre.handled = true;
    if (op) {
      // Drapes again (with a cautery-free close) cancels before the first incision only, like the original
      if (op.step === 0) {
        ops!.delete(zone);
        user.toChat(`<span class='notice'>You stop preparing ${escapeHtml(target.name)} for ${escapeHtml(op.proc.name)}.</span>`);
      } else user.toChat(`<span class='warning'>You're in the middle of ${escapeHtml(op.proc.name)}. Next: ${op.proc.steps[op.step].name}.</span>`);
      return;
    }
    const known = researchedDesignIds();
    const options = PROCEDURES.filter((p) => procedureFits(p, target) && p.zones.includes(zone) && (!p.design || known.has(p.design)) && (!p.replacedBy || !known.has(p.replacedBy))).flatMap((p) => (p.choices ? p.choices.map((c) => ({ id: `${p.id}:${c}`, name: `${p.name} (${c})` })) : [{ id: p.id, name: p.name }]));
    if (!options.length) return user.toChat(`<span class='warning'>There are no procedures for the ${zone}.</span>`);
    user.client?.openWindow({ id: "picker:surgery", kind: "picker", title: `Surgery: ${target.name} (${zone})`, width: 300, height: 260, data: { ui: "surgery", action: "start", arg: "proc", extra: { target: target.id, zone }, options } });
    return;
  }
  if (!op || op.busy) return;
  if (!toolChance(item, op.proc.steps[op.step])) return;
  pre.handled = true;
  void doStep(user, target, op, item);
});

registerUI("surgery", (p, action, params) => {
  const user = p.mob;
  const target = world.get(Number(params.target));
  const raw = String(params.proc ?? "");
  const cut = raw.indexOf(":");
  const procId = cut < 0 ? raw : raw.slice(0, cut);
  let choice: string | undefined = cut < 0 ? undefined : raw.slice(cut + 1);
  const proc = PROCEDURES.find((x) => x.id === procId);
  const zone = String(params.zone ?? "");
  if (action !== "start" || !user || !proc || !canOperateOn(target) || !user.adjacent(target) || !proc.zones.includes(zone) || !procedureFits(proc, target)) return;
  if (proc.choices && !proc.choices.includes(choice ?? "")) return;
  if (proc.design && !researchedDesignIds().has(proc.design)) return;
  if (proc.textPrompt) {
    choice = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 1024);
    if (!choice) {
      p.openWindow({ id: "textinput:surgery", kind: "textinput", title: proc.name, width: 360, height: 200, data: { ui: "surgery", action: "start", arg: "text", prompt: proc.textPrompt, maxLength: 1024, extra: { target: target.id, zone, proc: proc.id } } });
      return;
    }
  }
  let ops = operations.get(target);
  if (!ops) operations.set(target, (ops = new Map()));
  if (ops.has(zone)) return;
  ops.set(zone, { proc, zone, step: 0, busy: false, choice });
  user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} drapes ${escapeHtml(target.name)}'s ${zone}, preparing for ${escapeHtml(proc.name)}.</span>`);
  user.toChat(`<span class='notice'>First step: ${proc.steps[0].name}.</span>`);
});


/** read-only peek at what's going on with a patient (the operating computer shows this) */
export function activeOperations(t: Human) {
  const ops = operations.get(t);
  if (!ops) return [];
  return [...ops.values()].map((o) => ({ name: o.proc.name, zone: o.zone, step: o.proc.steps[o.step]?.name ?? "finishing", stepNum: o.step + 1, steps: o.proc.steps.length }));
}

// Surgery! Ported (simplified) from modules/surgery. Use surgical drapes on someone lying down to pick a
// procedure for the body part you're aiming at, then follow the steps with the right tools.
// Operating tables are best, normal tables are ok, the floor is a bad idea, and awake patients squirm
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
import { Bodypart, attachLimb } from "../mobs/limbs";

interface Step {
  name: string;
  /** Tool type paths that work, with their success chance (the original implements_step list) */
  tools: Record<string, number>;
  /** Deciseconds */
  time: number;
  begin: string;
  success(target: Human, user: Mob, zone: string): string | void;
  fail?: string;
  /** a failure with its own consequences, instead of the default slip */
  failure?(target: Human, user: Mob): void;
}

interface Procedure {
  id: string;
  name: string;
  /** /datum/surgery/advanced: only offered once the station has researched this design id */
  design?: string;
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

const PROCEDURES: Procedure[] = [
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

function canOperateOn(t: Atom | undefined): t is Human {
  return t instanceof Human && t.lying;
}

function toolChance(item: Item, step: Step): number {
  for (const [path, chance] of Object.entries(step.tools)) if (item.isType(path)) return chance;
  return 0;
}

async function doStep(user: Mob, target: Human, op: Operation, item: Item) {
  const step = op.proc.steps[op.step];
  const base = toolChance(item, step);
  if (!base) return false;
  op.busy = true;
  user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${step.begin} ${escapeHtml(target.name)}'s ${op.zone}.</span>`);
  const ok = await user.doAfter(step.time, target);
  op.busy = false;
  if (!ok) return true;
  // awake patients wriggle. painkillers/sleeping/crit make it easy
  const awake = target.stat === Stat.Conscious && !target.reagents?.has("/datum/reagent/medicine/morphine");
  const chance = base * surfaceModifier(target) * (awake ? 0.8 : 1);
  if (!prob(chance) && step.failure) {
    step.failure(target, user);
    return true;
  }
  if (!prob(chance)) {
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} ${step.fail ?? "screws up"}, hurting ${escapeHtml(target.name)}!</span>`);
    target.adjustBruteLoss(5);
    if (awake) target.emote("scream", false);
    return true;
  }
  const note = step.success(target, user, op.zone);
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
  if (!item) return;
  const zone = user.zoneSelected === "eyes" || user.zoneSelected === "mouth" ? "head" : user.zoneSelected;
  const ops = operations.get(target);
  const op = ops?.get(zone);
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
    const options = PROCEDURES.filter((p) => p.zones.includes(zone) && (!p.design || known.has(p.design))).map((p) => ({ id: p.id, name: p.name }));
    if (!options.length) return user.toChat(`<span class='warning'>There are no procedures for the ${zone}. Aim at the head or chest.</span>`);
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
  const proc = PROCEDURES.find((x) => x.id === params.proc);
  const zone = String(params.zone ?? "");
  if (action !== "start" || !user || !proc || !canOperateOn(target) || !user.adjacent(target) || !proc.zones.includes(zone)) return;
  let ops = operations.get(target);
  if (!ops) operations.set(target, (ops = new Map()));
  if (ops.has(zone)) return;
  ops.set(zone, { proc, zone, step: 0, busy: false });
  user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} drapes ${escapeHtml(target.name)}'s ${zone}, preparing for ${escapeHtml(proc.name)}.</span>`);
  user.toChat(`<span class='notice'>First step: ${proc.steps[0].name}.</span>`);
});


/** read-only peek at what's going on with a patient (the operating computer shows this) */
export function activeOperations(t: Human) {
  const ops = operations.get(t);
  if (!ops) return [];
  return [...ops.values()].map((o) => ({ name: o.proc.name, zone: o.zone, step: o.proc.steps[o.step]?.name ?? "finishing", stepNum: o.step + 1, steps: o.proc.steps.length }));
}

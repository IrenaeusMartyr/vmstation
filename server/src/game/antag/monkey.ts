// Monkey mode and Jungle Fever, from gamemodes/monkey/monkey.dm, antagonists/monkey and
// diseases/transformation.dm (jungle_fever). Patient zero carries a strain the scanners can't see; at stage five
// it turns its host into a monkey, and infected monkeys spread it with a bite. The monkeys win if an infected
// monkey makes it to CentCom on the shuttle. :k talks to the other infected monkeys.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Organ } from "../medical/organs";
import { Heart } from "../medical/internal_organs/heart";
import { registerType } from "../../engine/registry";
import { AntagDatum, Objective } from "./antag";
import { registerMode, pickAntags } from "../gamemodes/modes";
import { monkeyize } from "../genetics/mutations";
import { SSshuttle } from "../shuttle/emergency";
import { Subsystem, Master } from "../../controllers/master";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import type { Player } from "../../net/player";

/** One host's Jungle Fever */
interface Fever {
  stage: number;
  /** monkeymode: no cure, and patient zero's strain stays off the scanners */
  monkeymode: boolean;
  hidden: boolean;
}
const fevers = new Map<Carbon, Fever>();
export const hasFever = (m: Atom) => m instanceof Carbon && fevers.has(m);

/** ForceContractDisease(jungle_fever) */
export function contractFever(m: Carbon, monkeymode = false) {
  if (fevers.has(m) || m.stat === Stat.Dead) return false;
  // monkeymode after_add(): visible on everyone but the monkey leaders
  fevers.set(m, { stage: 1, monkeymode, hidden: monkeymode && isMonkeyLeader(m) });
  log(LogCategory.Game, `${m.ckey ?? "npc"}/${m.name} contracted Jungle Fever`);
  return true;
}
export function cureFever(m: Carbon) {
  if (!fevers.delete(m)) return;
  // cure(): remove_monkey()
  const a = monkeyAntags.find((x) => x.mob === m && !x.removed);
  if (a && !a.leader) removeMonkey(m);
}

const STAGE4 = ["<span class='warning'>Your back hurts.</span>", "<span class='warning'>You breathe through your mouth.</span>", "<span class='warning'>You have a craving for bananas.</span>", "<span class='warning'>Your mind feels clouded.</span>"];

class JungleFeverSubsystem extends Subsystem {
  override name = "Jungle Fever";
  override wait = 20;
  override priority = 20;
  override fire() {
    for (const [m, f] of [...fevers]) {
      if (m.destroyed) {
        fevers.delete(m);
        continue;
      }
      if (m.stat === Stat.Dead) continue;
      // cures = adminordrazine, cure_chance 1 (monkeymode has no cure)
      if (!f.monkeymode && (m as Carbon & { reagents?: { has(p: string): boolean } }).reagents?.has("/datum/reagent/medicine/adminordrazine") && prob(1)) {
        cureFever(m);
        continue;
      }
      // stage_prob = 4
      if (f.stage < 5 && prob(4)) f.stage++;
      switch (f.stage) {
        case 2:
          if (prob(2)) m.toChat(`<span class='notice'>Your ${pick(["back", "arm", "leg", "elbow", "head"])} itches.</span>`);
          break;
        case 3:
          if (prob(4)) {
            m.toChat("<span class='danger'>You feel a stabbing pain in your head.</span>");
            m.confused += 10;
          }
          break;
        case 4:
          if (prob(8)) m.toChat(pick(STAGE4));
          if (prob(3)) m.say(pick(["Eeek, ook ook!", "Eee-eeek!", "Eeee!", "Ungh, ungh."]));
          break;
        case 5:
          transform(m, f);
          break;
      }
    }
  }
}
Master.add(new JungleFeverSubsystem());

/** do_disease_transformation(): humans become monkeys, and join the monkeys */
function transform(m: Carbon, f: Fever) {
  if (!(m instanceof Human)) return;
  m.toChat("<span class='warning'>You feel like monkeying around.</span>");
  if (m.ckey && !isMonkey(m)) addMonkey(m, false);
  fevers.delete(m);
  monkeyize(m);
  const mk = m.loc;
  if (mk instanceof Carbon && mk.isType("/mob/living/carbon/monkey")) {
    // TR_KEEPVIRUS: the monkey still has it
    fevers.set(mk, f);
    (mk as Carbon & { ventcrawler: number }).ventcrawler = 2;
    const a = m.antags.get("monkey") as MonkeyAntag | undefined;
    if (a) {
      m.antags.delete("monkey");
      a.mob = mk;
    }
  }
}

// Monkey bites pass it on (carbon_defense.dm attack_paw)
world.events.on("monkeyBite", (biter: Mob, target: Atom) => {
  if (!(biter instanceof Carbon) || !(target instanceof Carbon)) return;
  const f = fevers.get(biter);
  if (f) contractFever(target, f.monkeymode);
});

// Health analyzers see it (unless it's patient zero's hidden strain)
world.events.on("healthScan", (m: Living, lines: string[]) => {
  const f = m instanceof Carbon ? fevers.get(m) : undefined;
  if (!f || f.hidden) return;
  lines.push(`<span class='danger'><b>Warning: Jungle Fever detected</b><br>Stage: ${f.stage}/5. Spread: Monkey Bites. Possible cure: Death.</span>`);
});
world.events.on("mobDeath", (m: Atom) => {
  if (m instanceof Carbon) fevers.delete(m);
});

// ---- the antagonists ----
const monkeyAntags: MonkeyAntag[] = [];
const isMonkey = (m: Mob) => monkeyAntags.some((a) => a.mob === m && !a.removed);
const isMonkeyLeader = (m: Mob) => monkeyAntags.some((a) => a.mob === m && a.leader && !a.removed);

class MonkeyObjective extends Objective {
  explanation = "Ensure that infected monkeys escape on the emergency shuttle!";
  check() {
    return infectedMonkeysEscaped();
  }
}

export class MonkeyAntag extends AntagDatum {
  override id = "monkey";
  override name = "Monkey";
  leader = false;
  removed = false;
  /** The current body: the human at first, then the monkey */
  mob: Mob;
  constructor(mob: Mob, leader: boolean) {
    super(mob instanceof Human ? mob : null, mob.ckey ?? null);
    this.mob = mob;
    this.leader = leader;
    if (leader) this.name = "Monkey Leader";
  }
  override onGain() {
    super.onGain();
    monkeyAntags.push(this);
    this.objectives.push(new MonkeyObjective(this));
    if (this.mob instanceof Carbon) contractFever(this.mob, true);
    if (this.leader && this.mob instanceof Human) {
      // the heart of freedom replaces their heart
      for (const o of [...this.mob.contents]) if (o instanceof Organ && o.slot === "heart") o.qdel();
      world.spawn("/obj/item/organ/heart/freedom", this.mob);
    }
  }
  override greet() {
    const m = this.mob;
    if (this.leader) {
      m.toChat("<B><span class='notice'>You are the Jungle Fever patient zero!!</B></span>");
      m.toChat("<b>You have been planted onto this station by the Animal Rights Consortium.</b>");
      m.toChat("<b>Soon the disease will transform you into an ape. Afterwards, you will be able spread the infection to others with a bite.</b>");
      m.toChat("<b>While your infection strain is undetectable by scanners, any other infectees will show up on medical equipment.</b>");
      m.toChat("<b>Your mission will be deemed a success if any of the live infected monkeys reach CentCom.</b>");
      m.toChat("<b>As an initial infectee, you will be considered a 'leader' by your fellow monkeys.</b>");
    } else {
      m.toChat("<b>You are a monkey now!</b>");
      m.toChat("<b>Bite humans to infect them, follow the orders of the monkey leaders, and help fellow monkeys!</b>");
      m.toChat("<b>Ensure at least one infected monkey escapes on the Emergency Shuttle!</b>");
      m.toChat("<b><i>As an intelligent monkey, you know how to use technology and how to ventcrawl while wearing things.</i></b>");
    }
    m.toChat("<b>You can use :k to talk to fellow monkeys!</b>");
    m.client?.sendSound({ file: "sound/ambience/antag/monkey", volume: 100 });
    this.greeted = true;
  }
}
export function addMonkey(m: Mob, leader: boolean) {
  if (isMonkey(m) || isMonkeyLeader(m)) return null;
  const a = new MonkeyAntag(m, leader);
  a.onGain();
  a.greet();
  return a;
}
function removeMonkey(m: Mob) {
  for (const a of monkeyAntags) if (a.mob === m) a.removed = true;
}

/** The heart of freedom: refuses to give up */
export class FreedomHeart extends Heart {
  override type = "/obj/item/organ/heart/freedom";
  minNextAdrenaline = 0;
  override initialize() {
    super.initialize();
    this.slot = "heart";
  }
  override onLife() {
    super.onLife();
    const o = this.owner;
    if (!o) return;
    if (o.stat === Stat.Dead || o.health >= 5 || world.time <= this.minNextAdrenaline) return;
    // anywhere from 4.5 to 10 minutes
    this.minNextAdrenaline = world.time + rand(250, 600);
    o.toChat("<span class='userdanger'>You feel yourself dying, but you refuse to give up!</span>");
    o.adjustBruteLoss(-15);
    o.adjustFireLoss(-15);
    const r = (o as Human & { reagents?: { amount(p: string): number; add(p: string, n: number): void } }).reagents;
    if (r && r.amount("/datum/reagent/medicine/ephedrine") < 20) r.add("/datum/reagent/medicine/ephedrine", 10);
  }
}
registerType("/obj/item/organ/heart/freedom", FreedomHeart);

// :k: the monkey hivemind
world.events.on("hivemindSay", (m: Mob, text: string, result: { handled: boolean }, channel?: string) => {
  if (channel && channel !== "monkey") return;
  const lead = isMonkeyLeader(m);
  if (!lead && !(m.isType("/mob/living/carbon/monkey") && isMonkey(m))) return;
  result.handled = true;
  if (prob(75) && m.isType("/mob/living/carbon/monkey")) m.visibleMessage(`<span class='notice'>${e(m.name)} chimpers.</span>`);
  const msg = `<span class='${lead ? "monkeylead" : "monkeyhive"}'><b><font size=2>[${lead ? "Monkey Leader" : "Monkey"}]</font> ${e(m.name)}</b>: ${e(text)}</span>`;
  for (const o of world.mobs) if (o.isType("/mob/dead") || ((isMonkeyLeader(o) || (o.isType("/mob/living/carbon/monkey") && isMonkey(o))))) o.toChat(msg);
  log(LogCategory.Say, `MONKEY ${m.ckey}/${m.name}: ${text}`);
});

const onCentCom = (m: Mob) => world.levelsWithTrait("centcom").some((l) => l.z === m.z) || SSshuttle.escaped(m as never);
function infectedMonkeysEscaped() {
  if (SSshuttle.mode !== "endgame") return false;
  return [...fevers.keys()].some((m) => m.isType("/mob/living/carbon/monkey") && m.stat !== Stat.Dead && onCentCom(m));
}

// ---- the mode ----
registerMode("monkey", () => ({
  name: "monkey",
  publicName: "secret",
  minPlayers: 20,
  probability: 0,
  postSetup(crew: Player[]) {
    monkeyAntags.length = 0;
    fevers.clear();
    // players_per_carrier = 30
    const n = Math.max(Math.round(crew.length / 30), 1);
    for (const p of pickAntags(crew, "monkey", n, ["Cyborg", "AI"])) {
      if (!(p.mob instanceof Human)) continue;
      addMonkey(p.mob, true);
      log(LogCategory.Game, `${p.ckey} has been selected as a Jungle Fever carrier`);
    }
  },
  announce() {
    world.broadcast("<b>The current game mode is - Monkey!</b><br><span class='Monkey'>One or more crewmembers have been infected with Jungle Fever! Crew: Contain the outbreak. None of the infected monkeys may escape alive to CentCom. Monkeys: Ensure that your kind lives on! Rise up against your captors!</span>");
  },
  checkFinished() {
    if (SSshuttle.mode === "endgame") return true;
    // Every infectee dead and nobody on the station still carrying it
    const infectees = monkeyAntags.filter((a) => !a.removed);
    if (!infectees.length) return false;
    if (infectees.some((a) => a.mob.stat !== Stat.Dead && !a.mob.destroyed)) return false;
    return ![...fevers.keys()].some((m) => m instanceof Human && m.client && m.stat !== Stat.Dead && m.z === world.stationZ);
  },
  finishedReason: "The staff managed to contain the monkey infestation!",
  report() {
    return infectedMonkeysEscaped()
      ? "<div class='panel redborder'><span class='redtext big'>The monkeys have overthrown their captors! Eeek eeeek!!</span></div>"
      : "<div class='panel redborder'><span class='redtext big'>The staff managed to contain the monkey infestation!</span></div>";
  },
}));

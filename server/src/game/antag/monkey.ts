// Monkey mode and the monkey antagonists (gamemodes/monkey/monkey.dm, antagonists/monkey/monkey.dm, the :k saymode).
// Patient zero carries a strain of Jungle Fever the scanners can't see on them (disease/transformations.ts); at stage
// five it turns its host into a monkey, and infected monkeys spread it with a bite. The monkeys win if an infected
// monkey makes it to CentCom on the shuttle. :k talks to the other infected monkeys.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Heart } from "../medical/internal_organs/heart";
import { registerType } from "../../engine/registry";
import { AntagDatum, Objective } from "./antag";
import { registerMode, pickAntags } from "../gamemodes/modes";
import { monkeyize } from "../genetics/mutations";
import { healOverallDamage, BODYPART_ORGANIC } from "../mobs/bodyparts";
import { SSshuttle } from "../shuttle/emergency";
import { diseasesOf, hasDisease, forceContractDisease } from "../disease/disease";
import { JungleFever, JungleFeverMonkeymode, monkeyHooks } from "../disease/transformations";
import { stationName } from "../station_name";
import { followLink } from "../mobs/observer";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import type { Player } from "../../net/player";

const MONKEYS_ESCAPED = 1, MONKEYS_LIVED = 2, MONKEYS_DIED = 3, DISEASE_LIVED = 4;

/** SSticker.mode.ape_infectees and ape_leaders, as antagonist datums (the port has no minds) */
const monkeyAntags: MonkeyAntag[] = [];
const active = () => monkeyAntags.filter((a) => !a.removed);
/** is_monkey() */
export const isMonkey = (m: Mob) => active().some((a) => a.mob === m);
/** is_monkey_leader() */
export const isMonkeyLeader = (m: Mob) => active().some((a) => a.mob === m && a instanceof MonkeyLeader);
const isMonkeyMob = (m: Mob) => m.isType("/mob/living/carbon/monkey");
const hasJungleFever = (m: Mob) => m instanceof Living && diseasesOf(m).some((D) => D instanceof JungleFever);
/** onCentCom() or onSyndieBase() */
const onCentCom = (m: Mob) => {
  const T = m.getTurf();
  return !!T && (world.levelsWithTrait("centcom").some((l) => l.z === T.z) || T.area.isType("/area/syndicate_mothership"));
};
const aliveMobs = () => [...world.mobs].filter((m): m is Living => m instanceof Living && m.stat !== Stat.Dead && !m.destroyed);

// ---- the antagonists ----

/** /datum/objective/monkey: an infected monkey escapes */
class MonkeyObjective extends Objective {
  explanation = "Ensure that infected monkeys escape on the emergency shuttle!";
  monkeysToWin = 1;
  escapedMonkeys = 0;
  check() {
    for (const M of aliveMobs()) if (isMonkeyMob(M) && hasJungleFever(M) && onCentCom(M)) this.escapedMonkeys++;
    return this.escapedMonkeys >= this.monkeysToWin;
  }
}

export class MonkeyAntag extends AntagDatum {
  override id = "monkey";
  override name = "Monkey";
  /** The team prints the round end report */
  override showRoundendReport = false;
  removed = false;
  /** The current body: the human at first, then the monkey */
  mob: Mob;
  constructor(mob: Mob) {
    super(mob instanceof Human ? mob : null, mob.ckey ?? null);
    this.mob = mob;
  }
  override onGain() {
    super.onGain();
    monkeyAntags.push(this);
    this.objectives.push(new MonkeyObjective(this));
    const L = this.mob;
    if (L instanceof Living) {
      const D = new JungleFeverMonkeymode();
      if (!hasDisease(L, D)) forceContractDisease(L, D);
    }
  }
  override greet() {
    const m = this.mob;
    m.toChat("<b>You are a monkey now!</b>");
    m.toChat("<b>Bite humans to infect them, follow the orders of the monkey leaders, and help fellow monkeys!</b>");
    m.toChat("<b>Ensure at least one infected monkey escapes on the Emergency Shuttle!</b>");
    m.toChat("<b><i>As an intelligent monkey, you know how to use technology and how to ventcrawl while wearing things.</i></b>");
    m.toChat("<b>You can use :k to talk to fellow monkeys!</b>");
    m.client?.sendSound({ file: "sound/ambience/antag/monkey", volume: 100 });
    this.greeted = true;
  }
  /** on_removal(): the Jungle Fever goes with it */
  onRemoval() {
    this.removed = true;
    const L = this.mob;
    if (L instanceof Living) for (const D of [...diseasesOf(L)]) if (D instanceof JungleFever) D.destroy();
  }
}

export class MonkeyLeader extends MonkeyAntag {
  override name = "Monkey Leader";
  override onGain() {
    super.onGain();
    // The heart of freedom replaces their heart
    if (this.mob instanceof Carbon) world.spawn<Heart>("/obj/item/organ/heart/freedom", null).insert(this.mob, false, false);
  }
  override onRemoval() {
    // Replace the heart of freedom with a normal heart
    if (this.mob instanceof Carbon) world.spawn<Heart>("/obj/item/organ/heart", null).insert(this.mob, false, false);
    super.onRemoval();
  }
  override greet() {
    const m = this.mob;
    m.toChat("<B><span class='notice'>You are the Jungle Fever patient zero!!</B></span>");
    m.toChat("<b>You have been planted onto this station by the Animal Rights Consortium.</b>");
    m.toChat("<b>Soon the disease will transform you into an ape. Afterwards, you will be able spread the infection to others with a bite.</b>");
    m.toChat("<b>While your infection strain is undetectable by scanners, any other infectees will show up on medical equipment.</b>");
    m.toChat("<b>Your mission will be deemed a success if any of the live infected monkeys reach CentCom.</b>");
    m.toChat("<b>As an initial infectee, you will be considered a 'leader' by your fellow monkeys.</b>");
    m.toChat("<b>You can use :k to talk to fellow monkeys!</b>");
    m.client?.sendSound({ file: "sound/ambience/antag/monkey", volume: 100 });
    this.greeted = true;
  }
}

/** add_monkey_leader() */
export function addMonkeyLeader(m: Mob) {
  if (isMonkeyLeader(m)) return null;
  const a = new MonkeyLeader(m);
  a.onGain();
  a.greet();
  return a;
}
/** add_monkey(): plain monkeys only (monkey_only) */
export function addMonkey(m: Mob) {
  if (isMonkey(m)) return null;
  const a = new MonkeyAntag(m);
  a.onGain();
  a.greet();
  return a;
}
/** remove_monkey() */
export function removeMonkey(m: Mob) {
  const a = active().find((x) => x.mob === m && !(x instanceof MonkeyLeader)) ?? active().find((x) => x.mob === m);
  if (!a) return false;
  a.onRemoval();
  return true;
}

monkeyHooks.isMonkey = isMonkey;
monkeyHooks.isMonkeyLeader = isMonkeyLeader;
monkeyHooks.addMonkey = (m) => void addMonkey(m);
monkeyHooks.removeMonkey = (m) => void removeMonkey(m);
// The antagonist follows its person into the monkey's body
monkeyHooks.monkeyize = (h) => {
  const mk = monkeyize(h);
  if (mk) for (const a of active()) if (a.mob === h) a.mob = mk;
  return mk;
};

/** The heart of freedom: refuses to give up */
export class FreedomHeart extends Heart {
  override type = "/obj/item/organ/heart/freedom";
  minNextAdrenaline = 0;
  override onLife() {
    super.onLife();
    const o = this.owner;
    if (!o) return;
    if (o.health < 5 && world.time > this.minNextAdrenaline) {
      // Anywhere from 4.5 to 10 minutes
      this.minNextAdrenaline = world.time + rand(250, 600);
      o.toChat("<span class='userdanger'>You feel yourself dying, but you refuse to give up!</span>");
      healOverallDamage(o, 15, 15, 0, BODYPART_ORGANIC);
      if (o.reagents.amount("/datum/reagent/medicine/ephedrine") < 20) o.reagents.add("/datum/reagent/medicine/ephedrine", 10);
    }
  }
}
registerType("/obj/item/organ/heart/freedom", FreedomHeart);

// :k: the monkey hivemind
world.events.on("hivemindSay", (m: Mob, text: string, result: { handled: boolean }, channel?: string) => {
  if (channel && channel !== "monkey") return;
  const lead = isMonkeyLeader(m);
  if (!lead && !(isMonkeyMob(m) && isMonkey(m))) return;
  result.handled = true;
  log(LogCategory.Say, `MONKEY ${m.ckey}/${m.name}: ${text}`);
  if (prob(75) && isMonkeyMob(m)) m.visibleMessage(`<span class='notice'>The ${e(m.name)} chimpers.</span>`);
  const msg = `<span class='${lead ? "monkeylead" : "monkeyhive"}'><b><font size=2>[${lead ? "Monkey Leader" : "Monkey"}]</font> ${e(m.name)}</b>: ${e(text)}</span>`;
  for (const M of world.mobs) {
    if (M.isType("/mob/dead")) M.toChat(`${followLink(m)} ${msg}`);
    if ((isMonkeyLeader(M) || isMonkeyMob(M)) && isMonkey(M)) M.toChat(msg);
  }
});

// ---- the team (datum/team/monkey) ----

function infectedMonkeysAlive() {
  return aliveMobs().some((M) => isMonkeyMob(M) && hasJungleFever(M));
}
function infectedMonkeysEscaped() {
  return aliveMobs().some((M) => isMonkeyMob(M) && hasJungleFever(M) && onCentCom(M));
}
function infectedHumansEscaped() {
  return aliveMobs().some((M) => M instanceof Human && hasJungleFever(M) && onCentCom(M));
}
function infectedHumansAlive() {
  return aliveMobs().some((M) => M instanceof Human && hasJungleFever(M));
}
function teamResult() {
  if (infectedMonkeysEscaped()) return MONKEYS_ESCAPED;
  if (infectedMonkeysAlive()) return MONKEYS_LIVED;
  if (infectedHumansAlive() || infectedHumansEscaped()) return DISEASE_LIVED;
  return MONKEYS_DIED;
}
/** printplayerlist() */
function printPlayers(list: MonkeyAntag[]) {
  return list
    .map((a) => {
      const m = a.mob;
      const status = m.destroyed || m.stat === Stat.Dead ? "<span class='redtext'>died</span>" : onCentCom(m) || SSshuttle.escaped(m as never) ? "<span class='greentext'>escaped</span>" : "<span class='greentext'>survived</span>";
      return `<b>${e(m.ckey ?? a.ckey ?? "?")}</b> was <b>${e(m.realName || m.name)}</b> and ${status}`;
    })
    .join("<br>");
}
world.events.on("roundEndReport", (extra: string[]) => {
  if (!monkeyAntags.length) return;
  const parts: string[] = [];
  switch (teamResult()) {
    case MONKEYS_ESCAPED:
      parts.push("<span class='greentext big'><B>Monkey Major Victory!</B></span>", `<span class='greentext'><B>Central Command and ${e(stationName())} were taken over by the monkeys! Ook ook!</B></span>`);
      break;
    case MONKEYS_LIVED:
      parts.push("<FONT size = 3><B>Monkey Minor Victory!</B></FONT>", `<span class='greentext'><B>${e(stationName())} was taken over by the monkeys! Ook ook!</B></span>`);
      break;
    case DISEASE_LIVED:
      parts.push("<span class='redtext big'><B>Monkey Minor Defeat!</B></span>", "<span class='redtext'><B>All the monkeys died, but the disease lives on! The future is uncertain.</B></span>");
      break;
    case MONKEYS_DIED:
      parts.push("<span class='redtext big'><B>Monkey Major Defeat!</B></span>", "<span class='redtext'><B>All the monkeys died, and Jungle Fever was wiped out!</B></span>");
      break;
  }
  const leaders = monkeyAntags.filter((a) => a instanceof MonkeyLeader);
  if (leaders.length) parts.push("<span class='header'>The monkey leaders were:</span>", printPlayers(leaders));
  const monkeys = monkeyAntags.filter((a) => !(a instanceof MonkeyLeader));
  if (monkeys.length) parts.push("<span class='header'>The monkeys were:</span>", printPlayers(monkeyAntags));
  extra.push(`<div class='panel redborder'>${parts.join("<br>")}</div>`);
});
world.events.on("roundStart", () => (monkeyAntags.length = 0));

// ---- the mode ----

/** check_monkey_victory() */
function checkMonkeyVictory() {
  if (SSshuttle.mode !== "endgame") return false;
  let escaped = 0;
  for (const M of aliveMobs()) if (isMonkeyMob(M) && hasJungleFever(M) && onCentCom(M)) escaped++;
  return escaped >= 1;
}

registerMode("monkey", () => ({
  name: "monkey",
  publicName: "secret",
  minPlayers: 20,
  probability: 0,
  postSetup(crew: Player[]) {
    monkeyAntags.length = 0;
    // players_per_carrier = 30
    const n = Math.max(Math.round(crew.length / 30), 1);
    for (const p of pickAntags(crew, "monkey", n, ["Cyborg", "AI"])) {
      if (!p.mob) continue;
      log(LogCategory.Game, `${p.ckey} has been selected as a Jungle Fever carrier`);
      addMonkeyLeader(p.mob);
    }
  },
  announce() {
    world.broadcast("<b>The current game mode is - Monkey!</b><br><span class='Monkey'>One or more crewmembers have been infected with Jungle Fever! Crew: Contain the outbreak. None of the infected monkeys may escape alive to CentCom. Monkeys: Ensure that your kind lives on! Rise up against your captors!</span>");
  },
  checkFinished() {
    if (SSshuttle.mode === "endgame") return true;
    for (const a of active()) if (!a.mob.destroyed && a.mob.stat !== Stat.Dead) return false;
    for (const H of aliveMobs()) {
      if (!(H instanceof Human) || !world.levelsWithTrait("station").some((l) => l.z === H.z)) continue;
      if (H.client && hasJungleFever(H)) return false;
    }
    return true;
  },
  finishedReason: "The staff managed to contain the monkey infestation!",
  report() {
    return checkMonkeyVictory()
      ? "<div class='panel redborder'><span class='redtext big'>The monkeys have overthrown their captors! Eeek eeeek!!</span></div>"
      : "<div class='panel redborder'><span class='redtext big'>The staff managed to contain the monkey infestation!</span></div>";
  },
}));

/** generate_report(): the command report's line about this mode */
export function monkeyModeReport() {
  return `Reports of an ancient ${pick(["retrovirus", "flesh eating bacteria", "disease", "magical curse blamed on viruses", "banana blight"])} outbreak that turn humans into monkeys has been reported in your quadrant.  Any such infections may be treated with banana juice.  If an outbreak occurs, ensure the station is quarantined to prevent a largescale outbreak at CentCom.`;
}

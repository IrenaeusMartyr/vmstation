// changelings. Ported from modules/antagonists/changeling. The important powers:
// Absorb, transform, regenerative stasis, armblade, fleshmend, adrenaline, stings, the hivemind.
// Chemicals regenerate over time, genetic points buy more powers from the evolution menu
import { removeAllEmbedded } from "../mobs/embedding";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob, MobAction } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Item as BaseItem } from "../../engine/item";
import { Human, Carbon } from "../mobs/human";
import { Living, GRAB_NECK } from "../mobs/living";
import { AntagDatum, Objective, pickCandidates } from "./antag";
import { registerMode, type GameMode } from "../gamemodes/modes";
import { makeTraitor } from "./traitor";
import { registerUI } from "../ui";
import { Subsystem, Master } from "../../controllers/master";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";
import type { Player } from "../../net/player";
import { Stat } from "../../engine/mob";
import { ChatType } from "@vmstation/shared";
import { mindOf } from "../mind";
import { mindswapResistantRoles } from "../spells/wizard_spells";

export interface Dna {
  name: string;
  ue: string;
  species: string;
  gender: Human["gender"];
  look: Record<string, unknown>;
}

export function dnaOf(h: Human): Dna {
  return { name: h.realName, ue: h.dnaUE, species: h.speciesId, gender: h.gender, look: { skinTone: h.skinTone, hairStyle: h.hairStyle, hairColor: h.hairColor, facialHairStyle: h.facialHairStyle, facialHairColor: h.facialHairColor, eyeColor: h.eyeColor } };
}

export function applyDna(h: Human, d: Dna) {
  h.realName = d.name;
  h.dnaUE = d.ue;
  h.gender = d.gender;
  Object.assign(h, d.look);
  h.setSpecies(d.species);
  h.updateName();
  h.updateIcon();
}

interface Power {
  id: string;
  name: string;
  icon: string;
  cost: number; // Genetic points
  chem: number; // Chemical cost to use
  desc: string;
  innate?: boolean;
  use(c: Changeling, h: Human): void | Promise<void>;
}

export class Changeling extends AntagDatum {
  protected override greetSound = "sound/ambience/antag/ling_aler";
  override name = "Changeling";
  override roleColor = "#800080";
  chems = 20;
  chemsMax = 75;
  geneticPoints = 10;
  absorbed: Dna[] = [];
  absorbedCount = 0;
  powers = new Set<string>();
  hiveName: string;
  inStasis = false;
  stingPower: string | null = null;
  blade: BaseItem | null = null;

  constructor() {
    super();
    this.hiveName = `${pick(["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta", "Iota", "Kappa", "Lambda", "Mu", "Nu", "Xi", "Omicron", "Pi", "Rho", "Sigma", "Tau", "Upsilon", "Phi", "Chi", "Psi", "Omega"])}`;
  }

  override onGain() {
    const h = this.body!;
    this.absorbed.push(dnaOf(h));
    h.grantLanguage("changeling");
    for (const p of POWERS.filter((x) => x.innate)) this.addPower(p);
    this.objectives.push(new AbsorbObjective(this, Math.floor(Math.random() * 3) + 2));
    this.rollObjectives(1);
    lings.add(this);
    super.onGain();
  }

  override greet() {
    this.announceRole();
    this.body?.toChat(`<span class='boldannounce'>We are ${escapeHtml(this.body!.realName)}. We can absorb people (grab them by the neck and use Absorb DNA) to take their identity. Our hivemind is :g. Use the Evolution Menu to gain new powers.</span>`);
  }

  addPower(p: Power) {
    this.powers.add(p.id);
    this.body?.addAction({ id: `ling_${p.id}`, name: p.name, icon: "icons/mob/actions/actions_changeling", state: p.icon, use: () => this.usePower(p) } as MobAction);
  }

  async usePower(p: Power) {
    const h = this.body;
    if (!h || h.destroyed) return;
    if (this.inStasis && p.id !== "revive") {
      h.toChat("<span class='warning'>We are regenerating!</span>");
      return;
    }
    if (h.stat === Stat.Dead && p.id !== "fakedeath" && p.id !== "revive") return;
    if (this.chems < p.chem) {
      h.toChat(`<span class='warning'>We require at least ${p.chem} units of chemicals to do that!</span>`);
      return;
    }
    this.chems -= p.chem;
    h.changeNextMove(5);
    await p.use(this, h);
    h.updateHud();
  }

  override roundendReport() {
    return super.roundendReport() + `<br>Absorbed ${this.absorbedCount} genomes.`;
  }
}

class AbsorbObjective extends Objective {
  explanation: string;
  needed: number;
  constructor(owner: AntagDatum, n: number) {
    super(owner);
    this.needed = n;
    this.explanation = `Extract ${n} compatible genomes.`;
  }
  check() {
    return (this.owner as Changeling).absorbedCount >= this.needed;
  }
}

const lings = new Set<Changeling>();
export function lingOf(m: Mob | null | undefined): Changeling | null {
  return m?.mind?.hasAntagDatum(Changeling) ?? null;
}

// ---- the powers ----
const POWERS: Power[] = [
  {
    id: "absorb", name: "Absorb DNA", icon: "absorb_dna", cost: 0, chem: 0, innate: true,
    desc: "Absorb the DNA of our victim. Requires a neck grab.",
    async use(c, h) {
      const target = h.pulling;
      if (!(target instanceof Human) || h.grabState < GRAB_NECK) {
        h.toChat("<span class='warning'>We must be tightly grabbing a creature by the neck to absorb them!</span>");
        return;
      }
      if (target.mind?.hasAntagDatum(Changeling)) {
        h.toChat("<span class='warning'>We can't absorb another changeling... yet.</span>");
        return;
      }
      for (const stage of [1, 2, 3]) {
        if (stage === 1) h.toChat("<span class='notice'>This creature is compatible. We must hold still...</span>");
        if (stage === 2) h.visibleMessage(`<span class='warning'>${escapeHtml(h.name)} extends a proboscis!</span>`, "<span class='notice'>We extend a proboscis.</span>", undefined, h);
        if (stage === 3) {
          h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} stabs ${escapeHtml(target.name)} with the proboscis!</span>`, `<span class='notice'>We stab ${escapeHtml(target.name)} with the proboscis.</span>`, undefined, h);
          target.toChat("<span class='userdanger'>You feel a sharp stabbing pain!</span>");
          target.adjustBruteLoss(60);
        }
        if (!(await h.doAfter(150, target, { needHands: false })) || h.pulling !== target) {
          h.toChat("<span class='warning'>Our absorption of the creature has been interrupted!</span>");
          return;
        }
      }
      h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} sucks the fluids from ${escapeHtml(target.name)}!</span>`, `<span class='notice'>We have absorbed ${escapeHtml(target.name)}.</span>`, undefined, h);
      c.absorbed.push(dnaOf(target));
      c.absorbedCount++;
      c.geneticPoints += 2;
      c.chems = Math.min(c.chemsMax, c.chems + 10);
      target.death();
      target.husked = true;
      target.updateIcon();
      log(LogCategory.Attack, `${h.ckey}/${h.name} absorbed ${target.ckey ?? "npc"}/${target.realName}`);
    },
  },
  {
    id: "transform", name: "Transform", icon: "transform", cost: 0, chem: 5, innate: true,
    desc: "We take on the appearance and voice of one we have absorbed.",
    use(c, h) {
      if (c.absorbed.length < 2) {
        h.toChat("<span class='warning'>We have no other DNA to become!</span>");
        c.chems += 5;
        return;
      }
      h.client?.openWindow({ id: "picker:lingtransform", kind: "picker", title: "Transform", width: 280, height: 360, data: { ui: "lingpick", action: "transform", arg: "i", options: c.absorbed.map((d, i) => ({ id: String(i), name: d.name })) } });
    },
  },
  {
    id: "fakedeath", name: "Reviving Stasis", icon: "fake_death", cost: 0, chem: 15, innate: true,
    desc: "We fall into a stasis, allowing us to regenerate and trick our enemies.",
    use(c, h) {
      c.inStasis = true;
      if (h.stat !== Stat.Dead) {
        h.death();
        h.toChat("<span class='notice'>We begin our stasis, preparing energy to arise once more.</span>");
      }
      h.addTimer(() => {
        c.inStasis = false;
        if (h.destroyed) return;
        h.toChat("<span class='notice'>We are ready to revive.</span>");
        h.addAction({ id: "ling_revive", name: "Revive", icon: "icons/mob/actions/actions_changeling", state: "revive", use: () => {
          h.fullyHeal(true);
          h.revive(true);
          removeAllEmbedded(h);
          h.removeAction("ling_revive");
          h.toChat("<span class='notice'>We have regenerated.</span>");
          h.visibleMessage(`<span class='warning'>${escapeHtml(h.name)} appears to wake from the dead, having healed all wounds!</span>`);
        } });
      }, 400);
    },
  },
  {
    id: "hivemind", name: "Hivemind", icon: "hivemind_channel", cost: 0, chem: 0, innate: true,
    desc: "Talk to other changelings with :g",
    use(c, h) {
      h.toChat("<span class='changeling'>Prefix your message with :g to speak to the hivemind.</span>");
    },
  },
  {
    id: "evolution", name: "Evolution Menu", icon: "panacea", cost: 0, chem: 0, innate: true,
    desc: "Buy new powers with genetic points.",
    use(c, h) {
      openEvolution(c, h);
    },
  },
  {
    id: "armblade", name: "Arm Blade", icon: "armblade", cost: 2, chem: 20,
    desc: "We reform one of our arms into a deadly blade.",
    use(c, h) {
      if (c.blade && !c.blade.destroyed) {
        h.visibleMessage(`<span class='warning'>With a sickening crunch, ${escapeHtml(h.name)} reforms their blade into an arm!</span>`);
        c.blade.qdel();
        c.blade = null;
        c.chems += 20;
        return;
      }
      if (h.getActiveHeld()) {
        h.toChat("<span class='warning'>Our active hand must be empty!</span>");
        c.chems += 20;
        return;
      }
      const blade = world.spawn<BaseItem>("/obj/item/melee/arm_blade", h.getTurf());
      blade.itemFlags |= 2; // NODROP
      h.putInActiveHand(blade);
      c.blade = blade;
      h.visibleMessage(`<span class='warning'>A grotesque blade forms around ${escapeHtml(h.name)}'s arm!</span>`);
      h.playSound("sound/effects/blobattack.ogg", 30, true);
    },
  },
  {
    id: "fleshmend", name: "Fleshmend", icon: "fleshmend", cost: 2, chem: 20,
    desc: "Our flesh rapidly regenerates, healing our burns, bruises and shortness of breath.",
    use(c, h) {
      h.toChat("<span class='notice'>We begin to heal rapidly.</span>");
      let n = 0;
      const tick = () => {
        if (h.destroyed || n++ >= 10) return;
        h.adjustBruteLoss(-10);
        h.adjustFireLoss(-5);
        h.adjustOxyLoss(-10);
        h.addTimer(tick, 10);
      };
      tick();
    },
  },
  {
    id: "adrenaline", name: "Adrenaline Sacs", icon: "adrenaline", cost: 2, chem: 30,
    desc: "We evolve additional sacs of adrenaline throughout our body, allowing us to get up instantly.",
    use(c, h) {
      h.toChat("<span class='notice'>Energy rushes through us.</span>");
      h.stunnedUntil = h.knockdownUntil = h.paralyzedUntil = h.unconsciousUntil = 0;
      h.adjustStaminaLoss(-100);
      if (h.resting) h.setResting(false, true);
      h.updateMobility();
    },
  },
  {
    id: "shriek", name: "Resonant Shriek", icon: "resonant_shriek", cost: 1, chem: 20,
    desc: "Our lungs and vocal cords shift, allowing us to briefly emit a noise that deafens and confuses the weak-minded.",
    use(c, h) {
      for (const m of world.mobsInView(h, 4)) {
        if (!(m instanceof Living) || m === h || lingOf(m)) continue;
        m.earDeaf = Math.max(m.earDeaf, 30);
        m.confused = Math.max(m.confused, 20);
        m.jitteriness += 50;
        m.toChat("<span class='userdanger'>You hear a ear piercing shriek and your senses dull!</span>");
      }
      for (const t of world.turfsInRange(h, 4)) for (const l of t.contents) if ((l as any).breakLightTube && prob(70)) (l as any).breakLightTube();
      h.playSound("sound/effects/screech.ogg", 100, true);
    },
  },
  {
    id: "sting_extract", name: "Extract DNA Sting", icon: "sting_extract", cost: 0, chem: 0, innate: true,
    desc: "We stealthily sting a target and extract their DNA (middle click a target with the sting ready).",
    use(c, h) {
      c.stingPower = c.stingPower === "extract" ? null : "extract";
      h.toChat(`<span class='notice'>${c.stingPower ? "We prepare to extract DNA. Middle click a target." : "We retract our sting."}</span>`);
    },
  },
  {
    id: "sting_blind", name: "Blind Sting", icon: "sting_blind", cost: 1, chem: 0,
    desc: "We temporarily blind our victim.",
    use(c, h) {
      c.stingPower = c.stingPower === "blind" ? null : "blind";
      h.toChat(`<span class='notice'>${c.stingPower ? "We prepare our blind sting. Middle click a target." : "We retract our sting."}</span>`);
    },
  },
  {
    id: "sting_mute", name: "Mute Sting", icon: "sting_mute", cost: 2, chem: 0,
    desc: "We silently sting our victim, completely silencing them for a short time.",
    use(c, h) {
      c.stingPower = c.stingPower === "mute" ? null : "mute";
      h.toChat(`<span class='notice'>${c.stingPower ? "We prepare our mute sting. Middle click a target." : "We retract our sting."}</span>`);
    },
  },
];

/** Stinging: middle click (the original MiddleClickOn for carbons) */
world.events.on("middleClick", (user: Mob, target: Mob) => {
  if (user instanceof Human) sting(user, target);
});
function sting(self: Human, target: Mob) {
  const c = lingOf(self);
  if (!c?.stingPower || !(target instanceof Human) || target === self) return;
  if (Math.max(Math.abs(target.x - self.x), Math.abs(target.y - self.y)) > 2) return;
  const costs: Record<string, number> = { extract: 25, blind: 20, mute: 20 };
  if (c.chems < costs[c.stingPower]) {
    self.toChat("<span class='warning'>Not enough chemicals!</span>");
    return;
  }
  c.chems -= costs[c.stingPower];
  self.changeNextMove(5);
  log(LogCategory.Attack, `${self.ckey} used ${c.stingPower} sting on ${target.ckey ?? "npc"}/${target.name}`);
  switch (c.stingPower) {
    case "extract":
      c.absorbed.push(dnaOf(target));
      self.toChat(`<span class='notice'>We extract the DNA of ${escapeHtml(target.realName)}.</span>`);
      break;
    case "blind":
      target.eyeBlind = Math.max(target.eyeBlind, 20);
      target.eyeBlurry = Math.max(target.eyeBlurry, 40);
      target.toChat("<span class='danger'>Your eyes burn horrifically!</span>");
      break;
    case "mute":
      target.silent = Math.max(target.silent, 30);
      break;
  }
  target.toChat("<span class='warning'>You feel a tiny prick.</span>");
  c.stingPower = null;
}

function openEvolution(c: Changeling, h: Human) {
  h.client?.openWindow({
    id: "lingevo",
    kind: "lingevo",
    title: "Changeling Evolution Menu",
    width: 420,
    height: 480,
    data: { points: c.geneticPoints, powers: POWERS.filter((p) => !p.innate).map((p) => ({ id: p.id, name: p.name, desc: p.desc, cost: p.cost, owned: c.powers.has(p.id) })) },
  });
}

registerUI("lingevo", (p, action, params) => {
  const h = p.mob as Human;
  const c = lingOf(h);
  if (!c || action !== "buy") return;
  const pw = POWERS.find((x) => x.id === params.id);
  if (!pw || pw.innate || c.powers.has(pw.id) || c.geneticPoints < pw.cost) return;
  c.geneticPoints -= pw.cost;
  c.addPower(pw);
  h.toChat(`<span class='notice'>We have evolved ${escapeHtml(pw.name)}.</span>`);
  openEvolution(c, h);
});
registerUI("lingpick", (p, action, params) => {
  const h = p.mob as Human;
  const c = lingOf(h);
  const d = c?.absorbed[Number(params.i)];
  if (!c || !d || action !== "transform") return;
  applyDna(h, d);
  h.visibleMessage(`<span class='warning'>${escapeHtml(h.name)} transforms!</span>`);
  h.toChat(`<span class='notice'>We transform into ${escapeHtml(d.name)}.</span>`);
});

/** chem regen: 1 per second like the original */
class ChangelingSubsystem extends Subsystem {
  override name = "changelings";
  override wait = 10;
  override priority = 85;
  override fire() {
    for (const c of lings) {
      if (!c.body || c.body.destroyed) continue;
      c.chems = Math.min(c.chemsMax, c.chems + (c.body.stat === Stat.Dead ? 0.5 : 1));
      (c.body as any).extraStatus = [["Chemical Storage", `${Math.round(c.chems)}/${c.chemsMax}`], ["Absorbed DNA", String(c.absorbed.length)]];
    }
  }
}
Master.add(new ChangelingSubsystem());

world.events.on("hivemindSay", (m: Mob, text: string, result: { handled: boolean }, channel?: string) => {
  if (channel && channel !== "changeling") return;
  if (m instanceof Human && hivemindSay(m, text)) result.handled = true;
});

/** Hivemind chat (:g) */
export function hivemindSay(h: Human, text: string) {
  const c = lingOf(h);
  if (!c) return false;
  for (const l of lings) l.body?.toChat(`<span class='changeling'><b>${escapeHtml(c.hiveName)}:</b> ${escapeHtml(text)}</span>`, ChatType.Say);
  for (const p of world.players) if (p.mob?.isType("/mob/dead")) p.toChat(`<span class='changeling'><b>${escapeHtml(c.hiveName)} (${escapeHtml(h.realName)}):</b> ${escapeHtml(text)}</span>`, ChatType.Deadchat);
  log(LogCategory.Say, `HIVEMIND ${h.ckey}/${c.hiveName}: ${text}`);
  return true;
}

export function makeChangeling(h: Human) {
  return mindOf(h).addAntagDatum(new Changeling());
}

/** The armblade item */
export class ArmBlade extends BaseItem {
  override type = "/obj/item/melee/arm_blade";
  override initialize() {
    super.initialize();
    this.force = 25;
    this.sharpness = 1;
    this.toolBehaviour = "crowbar"; // Armblades pry open airlocks in the original (with a delay, but whatever)
    (this as any).forceOpenDoors = true;
  }
}
registerType("/obj/item/melee/arm_blade", ArmBlade);

function lingMode(id: string, name: string, withTraitors: boolean): GameMode {
  return {
    name: id,
    publicName: "secret",
    minPlayers: id === "changeling" ? 15 : 0,
    probability: id === "changeling" ? 2 : 4,
    postSetup(crew: Player[]) {
      const n = Math.max(1, Math.floor(crew.length / 6));
      for (const h of pickCandidates(crew, "changeling", n)) makeChangeling(h);
      if (withTraitors) for (const h of pickCandidates(crew, "traitor", Math.max(1, Math.floor(crew.length / 10)))) makeTraitor(h);
    },
    announce() {
      world.broadcast(`<b>The current game mode is - ${escapeHtml(name)}!</b><br><b>There are alien changelings on the station. Do not let the changelings succeed!</b>`);
    },
  };
}
registerMode("changeling", () => lingMode("changeling", "Changeling", false));
registerMode("traitorchan", () => lingMode("traitorchan", "Traitor+Changeling", true));
void ({} as Item);
void Carbon;

// mind_transfer: a changeling's mind resists the swap
mindswapResistantRoles.push(Changeling);

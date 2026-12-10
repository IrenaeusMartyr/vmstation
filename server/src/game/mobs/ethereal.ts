// Ethereals, from species_types/ethereal.dm and the ethereal stomach in surgery/organs/stomach.dm. Living light:
// they glow in their own colour, dimming and fading towards a dull pink as they're hurt, and go dark when dead or
// hit by an EMP. They don't eat; a crystal battery in place of the stomach drains slowly and is topped up from
// recharge stations, light fixtures, liquid electricity and electric shocks. Low on charge they take more brute
// damage, and empty they start taking toxin damage.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Human } from "./human";
import { addSpecies, speciesBase } from "./species";
import { Stomach } from "../medical/internal_organs/stomach";
import { namesFile } from "../strings";
import { pick, prob } from "../util";
import { ETHEREAL_CHARGE_NONE, ETHEREAL_CHARGE_LOWPOWER, ETHEREAL_CHARGE_NORMAL, ETHEREAL_CHARGE_FULL, ETHEREAL_COLOR_LIST, etherealStomach, etherealCharge, isEthereal } from "./ethereal_charge";
export * from "./ethereal_charge";

/** ETHEREAL_CHARGE_FACTOR: drained every life tick */
const CHARGE_FACTOR = 0.12;

/** ETHEREAL_COLORS: the disco an emag sets off */
const EMAG_COLORS = ["#00ffff", "#ffc0cb", "#9400D3", "#4B0082", "#0000FF", "#00FF00", "#FFFF00", "#FF7F00", "#FF0000"];
/** r2/g2/b2: the colour a badly hurt ethereal fades to */
const HURT = [237, 164, 149];

// ---- the biological battery ----
export class EtherealStomach extends Stomach {
  override type = "/obj/item/organ/stomach/ethereal";
  crystalCharge = ETHEREAL_CHARGE_FULL;
  override onLife() {
    super.onLife();
    const owner = this.owner as Human | null;
    if (!owner) return;
    this.adjustCharge(-CHARGE_FACTOR);
  }
  adjustCharge(amount: number) {
    this.crystalCharge = Math.min(Math.max(this.crystalCharge + amount, ETHEREAL_CHARGE_NONE), ETHEREAL_CHARGE_FULL);
  }
}
registerType("/obj/item/organ/stomach/ethereal", EtherealStomach);

// ---- per-person state the species datum held ----
interface Glow {
  base: number[];
  current: string;
  emp: boolean;
  emag: boolean;
  empUntil: number;
}
const glows = new WeakMap<Human, Glow>();
const hex = (c: number[]) => "#" + c.map((v) => Math.round(Math.min(Math.max(v, 0), 255)).toString(16).padStart(2, "0")).join("");
function parse(c: string): number[] {
  const m = /^#?([0-9a-f]{6})$/i.exec(c);
  const v = m ? m[1] : "97ee63";
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
}
function glow(h: Human): Glow {
  let g = glows.get(h);
  if (!g) {
    // on_species_gain(): default_color = "#" + features["ethcolor"], random_features() having picked one if nothing did
    const base = parse(`#${(h.features.ethcolor ??= ETHEREAL_COLOR_LIST[pick(Object.keys(ETHEREAL_COLOR_LIST))])}`);
    g = { base, current: hex(base), emp: false, emag: false, empUntil: 0 };
    glows.set(h, g);
  }
  return g;
}

/** spec_updatehealth(): the glow follows health */
export function updateGlow(h: Human) {
  const g = glow(h);
  let colour: string;
  if (h.stat !== Stat.Dead && !g.emp) {
    const hp = Math.max(h.health, 0) / 100;
    if (!g.emag) g.current = hex(HURT.map((c, i) => c + (g.base[i] - c) * hp));
    h.lightRange = 1 + 2 * hp;
    h.lightPower = 1 + hp;
    h.lightColor = g.current;
    colour = g.current;
  } else {
    h.lightRange = 0;
    colour = "#808080";
  }
  if ((h as Human & { etherealColour?: string }).etherealColour !== colour) {
    (h as Human & { etherealColour?: string }).etherealColour = colour;
    h.updateIcon();
  }
}

/** handle_charge(): the alert, the brute weakness and starving on toxins */
function handleCharge(h: Human) {
  const charge = etherealCharge(h);
  const al = h as Human & { etherealAlert?: number };
  h.bruteModOverride = 1.25;
  if (charge <= ETHEREAL_CHARGE_NONE) al.etherealAlert = 3;
  else if (charge <= ETHEREAL_CHARGE_LOWPOWER) {
    al.etherealAlert = 2;
    if (h.health > 10.5) h.adjustToxLoss(0.65);
    h.bruteModOverride = 1.75;
  } else if (charge <= ETHEREAL_CHARGE_NORMAL) {
    al.etherealAlert = 1;
    h.bruteModOverride = 1.5;
  } else al.etherealAlert = 0;
}

function stopEmp(h: Human) {
  const g = glow(h);
  if (!g.emp || world.time < g.empUntil) return;
  g.emp = false;
  updateGlow(h);
  h.toChat("<span class='notice'>You feel more energized as your shine comes back.</span>");
}
function flicker(h: Human) {
  const g = glow(h);
  if (!g.emag || h.destroyed) return;
  g.current = pick(EMAG_COLORS);
  updateGlow(h);
  h.addTimer(() => flicker(h), 5);
}

addSpecies(speciesBase({
  id: "ethereal",
  name: "Ethereal",
  attackVerb: "burn",
  attackSound: "sound/weapons/etherealhit.ogg",
  missSound: "sound/weapons/etherealmiss.ogg",
  attackType: "burn",
  // They thrive on energy
  siemensCoeff: 0.5,
  bruteMod: 1.25,
  sexes: false,
  hasHair: false,
  noUnderwear: true,
  traits: [Trait.NoHunger],
  mutantStomach: "/obj/item/organ/stomach/ethereal",
  bodyColor: (h) => (h as Human & { etherealColour?: string }).etherealColour ?? h.mutantColor ?? "#97ee63",
  onGain: (h) => {
    glows.delete(h);
    // AGENDER
    h.gender = "plural";
    updateGlow(h);
  },
  onLose: (h) => {
    h.lightRange = 0;
    h.bruteModOverride = null;
    (h as Human & { etherealAlert?: number }).etherealAlert = 0;
    glows.delete(h);
  },
  life: (h) => {
    handleCharge(h);
    updateGlow(h);
  },
  onDeath: (h) => {
    updateGlow(h);
  },
  onEmp: (h, severity) => {
    const g = glow(h);
    g.emp = true;
    updateGlow(h);
    h.toChat("<span class='notice'>You feel the light of your body leave you.</span>");
    // out for 10 seconds, 20 for a heavy pulse; a new pulse resets the clock
    const dur = severity === 1 ? 200 : 100;
    g.empUntil = world.time + dur;
    h.addTimer(() => stopEmp(h), dur);
  },
  onEmag: (h, user) => {
    const g = glow(h);
    if (g.emag) return false;
    g.emag = true;
    if (user) user.toChat(`<span class='notice'>You tap ${e(h.name)} on the back with your card.</span>`);
    h.visibleMessage(`<span class='danger'>${e(h.name)} starts flickering in an array of colors!</span>`);
    flicker(h);
    // Disco mode for 30 seconds
    h.addTimer(() => {
      g.emag = false;
      updateGlow(h);
      h.visibleMessage(`<span class='danger'>${e(h.name)} stops flickering and goes back to their normal state!</span>`);
    }, 300);
    return true;
  },
  randomName: () => {
    const cap = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
    let n = `${pick(namesFile("ethereal"))} ${cap()}`;
    if (prob(65)) n += cap();
    return n;
  },
}));

// ---- charging ----
/** COMSIG_PROCESS_BORGCHARGER_OCCUPANT */
world.events.on("borgChargerOccupant", (m: Mob, amount: number) => {
  etherealStomach(m)?.adjustCharge(amount / 70);
});
/** COMSIG_LIVING_ELECTROCUTE_ACT: they soak some of it up */
world.events.on("electrocuteAct", (m: Mob, shockDamage: number, siemensCoeff: number, illusion: boolean) => {
  if (illusion) return;
  const s = etherealStomach(m);
  if (!s) return;
  s.adjustCharge(shockDamage * siemensCoeff * 2);
  m.toChat("<span class='notice'>You absorb some of the shock into your body!</span>");
});

// The low charge alert
world.events.on("humanAlerts", (h: Human, out: { id: string; icon: string; state: string; name: string; desc: string }[]) => {
  const lvl = (h as Human & { etherealAlert?: number }).etherealAlert ?? 0;
  if (!lvl || !isEthereal(h) || h.stat === Stat.Dead) return;
  out.push({ id: "ethereal_charge", icon: "icons/mob/screen_alert", state: `etherealcharge${lvl}`, name: "Low Blood Charge", desc: "Your blood's electric charge is running low, find a source of charge for your blood. Use a recharging station found in robotics or the dormitory bathrooms, or eat some Ethereal-friendly food." });
});

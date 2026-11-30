// The sentient disease. Ported from modules/antagonists/disease: a ghost becomes a virus with a mind of its own.
// It picks patient zero, then rides along with its hosts, earning adaptation points for each one and spending
// them on symptoms (which every copy of it picks up at once) and on making its hosts cough, sneeze and secrete it.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { INVISIBILITY_OBSERVER } from "../mobs/observer";
import { infect, cure, diseasesOf, diseaseDef, registerDisease } from "../disease/disease";
import { buildAdvanceDef, ADVANCE_CURES } from "../disease/virology";
import { SSshuttle } from "../shuttle/emergency";
import { pollGhosts } from "../ghost_poll";
import { registerEvent } from "../events/events";
import { registerUI } from "../ui";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, shuffle, timeText } from "../util";

const e = escapeHtml;
const ICON = "icons/mob/actions/actions_minor_antag";

interface Ability {
  id: string;
  name: string;
  cost: number;
  required: number;
  startWith?: boolean;
  category: string;
  symptoms?: string[];
  action?: { id: string; name: string; state: string; cooldown: number; use(d: SentientDisease): boolean };
  desc: string;
}
const sym = (path: string, category: string, cost: number, required: number, name: string): Ability => ({ id: path.replace("/datum/symptom/", ""), name, cost, required, category, symptoms: [path], desc: name });
/** GLOB.disease_ability_singletons */
export const DISEASE_ABILITIES: Ability[] = [
  { id: "action_cough", name: "Voluntary Coughing", cost: 0, required: 0, startWith: true, category: "Active", desc: "Force the host you are following to cough with extra force, spreading your infection to those within two meters of your host even if your transmissibility is low. Cooldown: 10 seconds", action: { id: "disease_cough", name: "Cough", state: "cough", cooldown: 100, use: (d) => d.forceSpread("cough", 2) } },
  { id: "action_sneeze", name: "Voluntary Sneezing", cost: 2, required: 3, category: "Active", desc: "Force the host you are following to sneeze with extra force, spreading your infection to any victims in a 4 meter cone in front of your host even if your transmissibility is low. Cooldown: 20 seconds", action: { id: "disease_sneeze", name: "Sneeze", state: "sneeze", cooldown: 200, use: (d) => d.forceSpread("sneeze", 4, true) } },
  { id: "action_infect", name: "Secrete Infection", cost: 2, required: 3, category: "Active", desc: "Cause the host you are following to excrete an infective substance from their pores, causing all objects touching their skin to transmit your infection to anyone who touches them for the next 30 seconds. Cooldown: 40 seconds", action: { id: "disease_infect", name: "Secrete Infection", state: "infect", cooldown: 400, use: (d) => d.secrete() } },
  sym("/datum/symptom/cough", "Symptom (Weak)", 2, 4, "Involuntary Coughing"),
  sym("/datum/symptom/sneeze", "Symptom (Weak)", 2, 4, "Involuntary Sneezing"),
  ...["shedding", "beard", "hallucigen", "choking", "confusion", "vomit", "voice_change", "visionloss", "deafness", "fever", "shivering", "headache", "nano_boost", "nano_destroy", "viraladaptation", "viralevolution", "polyvitiligo", "disfiguration", "itching"].map((s) => sym(`/datum/symptom/${s}`, "Symptom", 4, 8, s)),
  ...["weight_loss", "sensory_restoration", "mind_restoration"].map((s) => sym(`/datum/symptom/${s}`, "Symptom (+)", 5, 8, s)),
  ...["fire", "flesh_eating", "genetic_mutation", "inorganic_adaptation", "narcolepsy", "youth"].map((s) => sym(`/datum/symptom/${s}`, "Symptom (Strong)", 4, 16, s)),
  ...["heal/starlight", "oxygen", "heal/chem", "heal/metabolism", "heal/darkness", "heal/water", "heal/plasma", "heal/radiation", "heal/coma"].map((s) => sym(`/datum/symptom/${s}`, "Symptom (Strong+)", 8, 16, s)),
];

let nextId = 1;
export class SentientDisease extends Mob {
  override type = "/mob/camera/disease";
  diseaseId = `sentient:${nextId++}`;
  freemove = true;
  freemoveEnd = Date.now() + 120_000;
  following: Living | null = null;
  points = 0;
  totalPoints = 0;
  nextAdaptation = 0;
  purchased = new Set<string>();
  cooldowns = new Map<string, number>();
  cures: string[] = [];
  diseaseName = "Sentient Virus";
  override initialize() {
    super.initialize();
    this.invisibility = INVISIBILITY_OBSERVER;
    this.seeInvisible = INVISIBILITY_OBSERVER;
    this.density = false;
    this.icon = "icons/mob/cameramob";
    this.iconState = "marker";
    this.sight = 16 | 4 | 8;
    world.mobs.add(this);
    // The cure is two of the hardest reagents in the table
    const tiers = shuffle(ADVANCE_CURES().slice(5));
    this.cures = [pick(tiers[0]), pick(tiers[1])];
    this.rebuild();
    this.addTimer(() => this.patientZeroTimeout(), 1200);
  }
  override destroy() {
    world.mobs.delete(this);
    super.destroy();
  }
  welcome() {
    this.toChat(`<span class='notice'>You are the Sentient Disease!</span>`);
    this.toChat("<span class='notice'>Infect members of the crew to gain adaptation points, and spread your infection further.</span>");
    this.toChat("<b>Objective #1</b>: Survive and infect as many people as possible.<br><b>Objective #2</b>: Ensure that at least one infected host escapes on the shuttle or an escape pod.");
    this.toChat(`<span class='warning'>You have ${timeText(this.freemoveEnd - Date.now())} to select your first host. Click on a human to select your host.</span>`);
  }
  /** Every copy of us, everywhere, follows the template */
  rebuild() {
    const symptoms = DISEASE_ABILITIES.filter((a) => this.purchased.has(a.id) && a.symptoms).flatMap((a) => a.symptoms!);
    const def = buildAdvanceDef(symptoms, this.diseaseId, this.diseaseName, this.cures);
    def.desc = "An apparently sentient virus, extremely adaptable and resistant to outside sources of mutation.";
    // It still spreads by contact at least; the cough and sneeze actions do the rest
    if (def.spread === "blood") def.spread = "contact";
    const existing = diseaseDef(this.diseaseId);
    if (existing) Object.assign(existing, def);
    else registerDisease(def);
  }
  hosts(): Living[] {
    return [...world.mobs].filter((m): m is Living => m instanceof Living && diseasesOf(m).some((i) => i.def.id === this.diseaseId));
  }
  // ---- picking patient zero ----
  forceInfect(h: Living) {
    if (!infect(h, this.diseaseId)) return false;
    if (this.freemove) this.endFreemove();
    return true;
  }
  patientZeroTimeout() {
    if (!this.freemove || this.destroyed) return;
    const candidates = shuffle([...world.mobs].filter((m): m is Human => m instanceof Human && m.stat !== Stat.Dead && m.z === world.stationZ));
    candidates.sort((a, b) => Number(!!b.client) - Number(!!a.client));
    for (const c of candidates) if (this.forceInfect(c)) return;
    this.toChat("<span class='userdanger'>No hosts were available for your disease to infect.</span>");
    this.qdel();
  }
  endFreemove() {
    this.freemove = false;
    this.addAction({ id: "disease_adapt", name: "Adaptation Menu", icon: ICON, state: "disease_menu", use: () => this.openMenu() });
    for (const a of DISEASE_ABILITIES) if (a.startWith) this.buy(a, true, false);
  }
  override relayMove(dir: number) {
    if (this.freemove) {
      const dest = this.getTurf()?.getStep?.(dir);
      this.dir = dir;
      if (dest) this.setLoc(dest, true);
      return;
    }
    // Moving cycles between hosts
    this.followNext(!!(dir & 9));
  }
  followNext(reverse = false) {
    const hosts = this.hosts();
    if (!hosts.length) return;
    const i = this.following ? hosts.indexOf(this.following) : -1;
    this.setFollowing(hosts[(i + (reverse ? -1 : 1) + hosts.length) % hosts.length]);
  }
  setFollowing(m: Living | null) {
    this.following = m;
    const t = m?.getTurf();
    if (t) this.setLoc(t, true);
  }
  /** Keep riding along with whoever we follow */
  track() {
    const t = this.following?.getTurf();
    if (t && t !== this.loc) this.setLoc(t, true);
  }
  override say() {}
  // ---- hosts coming and going ----
  added(m: Living) {
    this.points++;
    this.totalPoints = Math.max(this.totalPoints, this.hosts().length);
    this.toChat(`<span class='notice'>A new host, <b>${e(m.realName)}</b>, has been infected.</span>`);
    if (!this.following) this.setFollowing(m);
  }
  removed(m: Living) {
    this.toChat(`<span class='notice'>One of your hosts, <b>${e(m.realName)}</b>, has been purged of your infection.</span>`);
    if (this.following === m) this.followNext();
    if (!this.hosts().length) {
      this.toChat("<span class='userdanger'>The last of your infection has disappeared.</span>");
      this.setFollowing(null);
      this.qdel();
    }
  }
  // ---- adapting ----
  canBuy(a: Ability) {
    return Date.now() >= this.nextAdaptation && !this.purchased.has(a.id) && this.points >= a.cost && this.totalPoints >= a.required;
  }
  buy(a: Ability, silent = false, cooldown = true) {
    if (!silent) this.toChat(`<span class='notice'>Purchased ${e(a.name)}.</span>`);
    this.points -= a.cost;
    this.purchased.add(a.id);
    if (cooldown) this.adaptCooldown();
    if (a.symptoms) this.rebuild();
    if (a.action) {
      const act = a.action;
      this.addAction({ id: act.id, name: act.name, icon: ICON, state: act.state, use: () => {
        if ((this.cooldowns.get(act.id) ?? 0) > Date.now()) return;
        if (act.use(this)) this.cooldowns.set(act.id, Date.now() + act.cooldown * 100);
      } });
    }
  }
  refund(a: Ability) {
    if (!this.purchased.has(a.id) || Date.now() < this.nextAdaptation) return;
    this.toChat(`<span class='notice'>Refunded ${e(a.name)}.</span>`);
    this.points += a.cost;
    this.purchased.delete(a.id);
    this.adaptCooldown();
    if (a.symptoms) this.rebuild();
    if (a.action) this.removeAction(a.action.id);
  }
  adaptCooldown() {
    this.nextAdaptation = Date.now() + 120_000;
    this.toChat(`<span class='notice'>You have altered your genetic structure. You will be unable to adapt again for ${timeText(120_000)}.</span>`);
    this.addTimer(() => this.toChat("<span class='notice'>You are now ready to adapt again.</span>"), 1200);
  }
  openMenu() {
    const options = DISEASE_ABILITIES.map((a) => {
      const owned = this.purchased.has(a.id);
      return { id: a.id, name: `${owned ? "[REFUND] " : this.canBuy(a) ? "" : "(unavailable) "}${a.name} - ${a.category}, cost ${a.cost}${a.required ? `, needs ${a.required} total` : ""}` };
    });
    this.client?.openWindow({ id: "picker:diseasemenu", kind: "picker", title: `Adaptation Menu (${this.points}/${this.totalPoints} points)`, width: 460, height: 520, data: { ui: "disease", action: "adapt", arg: "ability", options } });
  }
  override statTabs() {
    const tabs = super.statTabs();
    let status = tabs.find((t) => t.name === "Status");
    if (!status) tabs.push((status = { name: "Status", lines: [] }));
    if (this.freemove) status.lines.push(["Host Selection Time", `${Math.max(0, Math.round((this.freemoveEnd - Date.now()) / 1000))}s`]);
    else {
      status.lines.push(["Adaptation Points", `${this.points}/${this.totalPoints}`]);
      status.lines.push(["Hosts", String(this.hosts().length)]);
      const wait = this.nextAdaptation - Date.now();
      if (wait > 0) status.lines.push(["Adaptation Ready", `${Math.round(wait / 1000)}s`]);
    }
    return tabs;
  }
  // ---- the active abilities ----
  forceSpread(emote: string, range: number, cone = false) {
    const h = this.following;
    if (!h) return false;
    if (h.stat !== Stat.Conscious) return this.toChat(`<span class='warning'>Your host must be conscious to ${emote}.</span>`), false;
    this.toChat(`<span class='notice'>You force ${e(h.realName)} to ${emote}.</span>`);
    h.emote(emote, false);
    const covered = h instanceof Human && (!!h.slots.wear_mask || !!(h as Human & { internal?: unknown }).internal);
    if (covered) return true;
    for (const m of world.mobsInView(h, range)) {
      if (!(m instanceof Living) || m === h) continue;
      if (cone && !facing(h, m)) continue;
      infect(m, this.diseaseId);
    }
    return true;
  }
  secrete() {
    const h = this.following;
    if (!(h instanceof Human)) return false;
    const until = Date.now() + 30_000;
    for (const i of h.contents) if (i instanceof Item && !i.isType("/obj/item/organ")) infective.set(i, { id: this.diseaseId, until });
    if (!h.slots.shoes) {
      const t = h.getTurf();
      if (t && !t.isType("/turf/open/space")) infective.set(t, { id: this.diseaseId, until });
    }
    return true;
  }
}
/** is_A_facing_B: within the cone in front of them */
function facing(a: Atom, b: Atom) {
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  const d = a.dir;
  return (d === 1 && dy > 0) || (d === 2 && dy < 0) || (d === 4 && dx > 0) || (d === 8 && dx < 0);
}
/** The infective component: things that pass the disease on when touched */
const infective = new WeakMap<Atom, { id: string; until: number }>();
world.events.on("touched", (target: Atom, user: Mob) => {
  const inf = infective.get(target);
  if (!inf || inf.until < Date.now() || !(user instanceof Living)) return;
  infect(user, inf.id);
});
world.events.on("mobMoved", (m: Mob) => {
  const t = m.getTurf();
  const inf = t && infective.get(t);
  if (inf && inf.until >= Date.now() && m instanceof Human && !m.slots.shoes) infect(m, inf.id);
});

const overminds = () => [...world.mobs].filter((m): m is SentientDisease => m instanceof SentientDisease && !m.destroyed);
world.events.on("diseaseContracted", (m: Living, id: string) => {
  for (const d of overminds()) if (d.diseaseId === id) d.added(m);
});
world.events.on("diseaseCured", (m: Living, id: string) => {
  for (const d of overminds()) if (d.diseaseId === id) d.removed(m);
});
// Riding along: the camera stays with its host
world.events.on("mobMoved", (m: Mob) => {
  for (const d of overminds()) if (d.following === m) d.track();
});
// Picking patient zero with a click; double-clicking a host follows them
world.events.on("preClick", (user: Mob, target: Atom, result: { handled: boolean }) => {
  if (!(user instanceof SentientDisease)) return;
  result.handled = true;
  if (user.freemove) {
    if (!(target instanceof Human)) return;
    if (!user.forceInfect(target)) user.toChat(`<span class='warning'>${e(target.name)} cannot be infected.</span>`);
    return;
  }
  if (target instanceof Living && user.hosts().includes(target)) user.setFollowing(target);
});

/** The objectives: still infecting someone, and someone infected got off the station */
export function diseaseObjectives(d: SentientDisease) {
  const hosts = d.hosts();
  const escaped = hosts.some((h) => SSshuttle.escaped(h) || h.getTurf()?.area.isType("/area/centcom"));
  return { infecting: hosts.length > 0, escaped };
}

registerEvent({ id: "sentient_disease", name: "Spawn Sentient Disease", path: "/datum/round_event_control/sentient_disease", fallbackWeight: 7, maxOccurrences: 1, minPlayers: 5, run: () => void (async () => {
  const candidates = await pollGhosts("Do you want to play as a sentient disease?", 15);
  const p = candidates.length ? pick(candidates) : null;
  if (!p) return;
  const centre = world.turfAt(Math.round((world.level(world.stationZ)?.width ?? 255) / 2), Math.round((world.level(world.stationZ)?.height ?? 255) / 2), world.stationZ);
  const d = world.spawn<SentientDisease>("/mob/camera/disease", centre);
  const old = p.mob;
  p.setMob(d);
  if (old && old !== d && old.isType("/mob/dead")) old.qdel();
  d.welcome();
  d.client?.openWindow({ id: "diseasename", kind: "textinput", title: "Select Name", width: 300, height: 160, data: { ui: "disease", action: "name", arg: "text", prompt: "Select a name for your disease", maxLength: 26 } });
  messageAdmins(`${d.ckey} has been made into a sentient disease by an event.`);
  log(LogCategory.Game, `${d.ckey} was spawned as a sentient disease by an event`);
})() });

registerUI("disease", (p, action, params) => {
  const d = p.mob;
  if (!(d instanceof SentientDisease)) return;
  if (action === "name") {
    const name = String(params.text ?? "").trim().slice(0, 26) || "Sentient Virus";
    const known = new Set(["Unknown", "Cold", "Flu", "The Cold", "Spanish Inquisition Flu", "Tuberculosis", "Space Retrovirus", "Anxiety", "Pierrot's Throat"]);
    if (known.has(name)) return d.toChat("<span class='warning'>You cannot use the name of such a well-known disease!</span>");
    d.diseaseName = name;
    d.name = d.realName = `${name} (Sentient Disease)`;
    d.rebuild();
    return;
  }
  if (action === "adapt") {
    const a = DISEASE_ABILITIES.find((x) => x.id === params.ability);
    if (!a) return;
    if (d.purchased.has(a.id)) d.refund(a);
    else if (d.canBuy(a)) d.buy(a);
    else d.toChat("<span class='warning'>You can't adapt that right now.</span>");
  }
});

registerType("/mob/camera/disease", SentientDisease);

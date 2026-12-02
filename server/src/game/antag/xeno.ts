// XENOMORPHS. ported (simplified) from modules/mob/living/carbon/alien. The life cycle:
// Egg -> facehugger jumps on a face -> embryo -> chestburster larva (a ghost volunteers) -> grows up ->
// drone/sentinel/hunter -> one drone becomes the queen -> more eggs. They eat plasma off their weeds,
// slash people, build resin, and talk on the hivemind (:a). The alien infestation event starts it all
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Intent, Stat, type Mob } from "../../engine/mob";
import type { HudPacket } from "@vmstation/shared";
import { ChatType } from "@vmstation/shared";
import { registerType, create } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Item } from "../../engine/item";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Structure } from "../objects/structures";
import { fireProjectile } from "../combat/weapons";
import { registerUI } from "../ui";
import { registerEvent } from "../events/events";
import { Subsystem, Master } from "../../controllers/master";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";

const ACTIONS = "icons/mob/actions/actions_xeno";
const HUGGER_TIME = 15_000; // ms on the face before it implants
const GESTATION = 240_000; // ms from implant to chestburst

/** What each caste can do */
interface Caste {
  id: string;
  name: string;
  state: string;
  maxHealth: number;
  maxPlasma: number;
  plasmaRate: number;
  speed: number;
}
const CASTES: Record<string, Caste> = {
  larva: { id: "larva", name: "alien larva", state: "larva0", maxHealth: 25, maxPlasma: 50, plasmaRate: 1, speed: 1 },
  drone: { id: "drone", name: "alien drone", state: "aliend", maxHealth: 125, maxPlasma: 500, plasmaRate: 15, speed: 1.5 },
  sentinel: { id: "sentinel", name: "alien sentinel", state: "aliens", maxHealth: 150, maxPlasma: 250, plasmaRate: 10, speed: 1.2 },
  hunter: { id: "hunter", name: "alien hunter", state: "alienh", maxHealth: 125, maxPlasma: 150, plasmaRate: 5, speed: 0.5 },
  queen: { id: "queen", name: "alien queen", state: "alienq", maxHealth: 400, maxPlasma: 500, plasmaRate: 20, speed: 3 },
};

export class Alien extends Living {
  override type = "/mob/living/carbon/alien";
  caste: Caste = CASTES.drone;
  plasma = 100;
  grown = 0;
  armed: "pounce" | "spit" | null = null;

  setCaste(id: string) {
    this.caste = CASTES[id] ?? CASTES.drone;
    this.maxHealth = this.caste.maxHealth;
    this.name = this.realName = `${this.caste.name} (${Math.floor(Math.random() * 900 + 100)})`;
    if (this.caste.id === "queen") this.icon = "icons/mob/alienqueen";
    else this.icon = "icons/mob/alien";
    this.updateIcon();
  }

  override updateIconState() {
    const base = this.caste.id === "larva" ? `larva${Math.min(2, Math.floor(this.grown / 60))}` : this.caste.state;
    this.iconState = this.stat === Stat.Dead ? `${base}_dead` : this.stat !== Stat.Conscious || this.lying ? `${base}_sleep` : base;
  }
  override movementDelay() {
    return super.movementDelay() + this.caste.speed - 1;
  }
  override hasHands() {
    return false;
  }
  override handleEnvironment() {}

  onWeeds() {
    return !!this.getTurf()?.contents.some((c) => c.isType("/obj/structure/alien/weeds"));
  }

  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Dead) return;
    if (this.onWeeds()) {
      this.plasma = Math.min(this.caste.maxPlasma, this.plasma + this.caste.plasmaRate * seconds * 0.5);
      this.adjustBruteLoss(-2 * seconds);
      this.adjustFireLoss(-2 * seconds);
    }
    if (this.caste.id === "larva") {
      this.grown += seconds;
      if (this.grown === 120 || (this.grown >= 120 && Math.floor(this.grown) % 30 === 0)) this.toChat("<span class='noticealien'>You are growing into a beautiful alien! It is time to choose a caste (Evolve button).</span>");
      this.updateIcon();
    }
    this.updateHud();
  }

  override hudData(): HudPacket {
    const a = (id: string, name: string, state: string) => ({ id, name, icon: ACTIONS, state });
    const actions = [a("hivemind", `Plasma: ${Math.round(this.plasma)}`, "alien_transfer")];
    if (this.caste.id === "larva") actions.push(a("evolve", "Evolve", "alien_evolve_larva"));
    else actions.push(a("weeds", "Plant Weeds (50)", "alien_plant"), a("resin", "Secrete Resin (55)", "alien_resin"));
    if (this.caste.id === "drone") actions.push(a("evolve", "Evolve into Queen (500)", "alien_evolve_drone"));
    if (this.caste.id === "queen") actions.push(a("egg", "Lay Egg (75)", "alien_egg"));
    if (this.caste.id === "sentinel") actions.push(a("spit", "Spit Neurotoxin (50)", "alien_neurotoxin_0"));
    if (this.caste.id === "hunter") actions.push(a("pounce", "Pounce", "alien_sneak"));
    return { kind: "silicon", health: this.healthHud(), intent: this.intent, actions };
  }

  usePlasma(n: number) {
    if (this.plasma < n) {
      this.toChat("<span class='noticealien'>Not enough plasma stored.</span>");
      return false;
    }
    this.plasma -= n;
    return true;
  }

  override useAction(id: string) {
    const t = this.getTurf();
    if (!t || this.stat !== Stat.Conscious) return;
    switch (id) {
      case "weeds":
        if (t.contents.some((c) => c.isType("/obj/structure/alien/weeds/node"))) return this.toChat("<span class='noticealien'>There's already a weed node here.</span>");
        if (this.usePlasma(50)) world.spawn("/obj/structure/alien/weeds/node", t);
        return;
      case "resin":
        if (t.contents.some((c) => c.density && c !== this)) return;
        if (this.usePlasma(55)) {
          world.spawn("/obj/structure/alien/resin/wall", this.getTurf()!.getStep(this.dir) ?? t);
          this.visibleMessage(`<span class='alertalien'>${escapeHtml(this.name)} vomits up a thick purple substance and shapes it into a wall!</span>`);
        }
        return;
      case "egg":
        if (t.contents.some((c) => c.isType("/obj/structure/alien/egg"))) return;
        if (this.usePlasma(75)) world.spawn("/obj/structure/alien/egg", t);
        return;
      case "spit":
      case "pounce":
        this.armed = this.armed === id ? null : id;
        this.toChat(`<span class='noticealien'>${this.armed ? `You prepare to ${id}. Click a target.` : "You relax."}</span>`);
        return;
      case "evolve":
        if (this.caste.id === "larva") {
          if (this.grown < 120) return this.toChat(`<span class='noticealien'>You are not fully grown yet (${Math.round(this.grown)}/120).</span>`);
          this.client?.openWindow({ id: "picker:xenoevolve", kind: "picker", title: "Evolve", width: 360, height: 220, data: { ui: "xeno", action: "evolve", arg: "caste", options: [
            { id: "drone", name: "Drone: builds the hive, can become the queen" },
            { id: "sentinel", name: "Sentinel: spits neurotoxin, guards the hive" },
            { id: "hunter", name: "Hunter: fast, pounces on prey" },
          ] } });
        } else if (this.caste.id === "drone") {
          if ([...world.mobs].some((m) => m instanceof Alien && m.caste.id === "queen" && m.stat !== Stat.Dead)) return this.toChat("<span class='noticealien'>We already have a queen.</span>");
          if (this.usePlasma(500)) evolve(this, "queen");
        }
        return;
    }
  }

  /** Slashing, tackling, pouncing, spitting */
  clickOn(target: Atom) {
    if (this.stat !== Stat.Conscious || !this.canClick()) return;
    this.faceAtom(target);
    if (this.armed === "spit") {
      this.armed = null;
      if (!this.usePlasma(50)) return;
      const t = this.getTurf()!;
      const proj = typeExists("/obj/item/projectile/bullet/neurotoxin") ? "/obj/item/projectile/bullet/neurotoxin" : "/obj/item/projectile/energy/electrode";
      fireProjectile(proj, t, target, this);
      this.changeNextMove(10);
      return;
    }
    if (this.armed === "pounce") {
      this.armed = null;
      const t = target.getTurf();
      const me = this.getTurf();
      if (!t || !me || t.z !== me.z || Math.max(Math.abs(t.x - me.x), Math.abs(t.y - me.y)) > 6) return;
      // Leap onto their tile and flatten them if they're alive
      this.forceMove(t);
      if (target instanceof Living && target !== this) {
        target.knockdown(100);
        target.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} pounces on ${escapeHtml(target.name)}!</span>`);
        log(LogCategory.Attack, `${this.ckey}/${this.name} pounced ${target.ckey ?? "npc"}/${target.name}`);
      }
      this.changeNextMove(20);
      return;
    }
    if (!(target instanceof Living) || !world.adjacent(this, target) || target instanceof Alien) return;
    this.changeNextMove(8);
    if (this.intent === Intent.Harm) {
      const dmg = this.caste.id === "larva" ? 3 : this.caste.id === "queen" ? 35 : 20;
      target.adjustBruteLoss(dmg);
      target.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} slashes at ${escapeHtml(target.name)}!</span>`);
      this.playSound("sound/weapons/slice.ogg", 50, true);
      log(LogCategory.Attack, `${this.ckey}/${this.name} slashed ${target.ckey ?? "npc"}/${target.name}`);
    } else if (this.intent === Intent.Disarm && this.caste.id !== "larva") {
      if (prob(80)) {
        target.knockdown(60);
        target.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} tackles ${escapeHtml(target.name)} down!</span>`);
        this.playSound("sound/weapons/pierce.ogg", 50, true);
      } else target.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} tries to tackle ${escapeHtml(target.name)}!</span>`);
    }
  }
}

function evolve(a: Alien, caste: string) {
  const t = a.getTurf();
  if (!t) return;
  const n = create<Alien>("/mob/living/carbon/alien/humanoid");
  world.register(n);
  n.forceMove(t);
  n.initialize();
  n.setCaste(caste);
  n.plasma = Math.min(n.caste.maxPlasma, a.plasma);
  if (a.client) a.client.setMob(n);
  else n.ckey = a.ckey;
  n.visibleMessage(`<span class='alertalien'>${escapeHtml(a.name)} begins to twist and contort... and becomes ${escapeHtml(n.name)}!</span>`);
  log(LogCategory.Game, `${a.ckey} evolved into ${caste}`);
  a.qdel();
}

/** a brand new larva somewhere, asks the ghosts who wants to be it */
export function spawnLarva(t: Turf) {
  const l = create<Alien>("/mob/living/carbon/alien/larva");
  world.register(l);
  l.forceMove(t);
  l.initialize();
  l.setCaste("larva");
  l.plasma = 0;
  for (const p of world.players) if (p.mob instanceof Observer && p.prefs.beSpecial.includes("alien") && !p.roleBans.has("alien")) {
    p.toChat(`<span class='ghostalert'>An alien larva has been born in ${escapeHtml(t.area.name)}! <a href='#' data-action='ui' data-ui='xeno' data-act='volunteer' data-larva='${l.id}'>(Become the larva)</a></span>`);
    p.notify("Alien larva", "Want to be a xenomorph?");
  }
  return l;
}

registerUI("xeno", (p, action, params) => {
  if (action === "volunteer") {
    const l = world.get(Number(params.larva));
    if (!(l instanceof Alien) || l.client || l.stat === Stat.Dead || !(p.mob instanceof Observer)) return p.toChat("<span class='warning'>Too late.</span>");
    p.setMob(l);
    l.toChat("<span class='alertalien'><b>You are an alien larva!</b> Hide, grow, then evolve. Talk to the hive with :a. Find hosts for the queen's eggs. Spread the hive.</span>");
    log(LogCategory.Game, `${p.ckey} became an alien larva`);
    return;
  }
  const a = p.mob;
  if (action === "evolve" && a instanceof Alien && a.caste.id === "larva" && a.grown >= 120 && ["drone", "sentinel", "hunter"].includes(String(params.caste))) evolve(a, String(params.caste));
});

// Aliens click with claws, not hands
world.events.on("preClick", (mob: Mob, target: Atom, pre: { handled: boolean }) => {
  if (!(mob instanceof Alien)) return;
  pre.handled = true;
  mob.clickOn(target);
});

// :a hivemind
world.events.on("hivemindSay", (m: Mob, text: string, result: { handled: boolean }, channel?: string) => {
  if (!(m instanceof Alien) || (channel && channel !== "alien")) return;
  result.handled = true;
  const html = `<span class='alien'><b>Hivemind, ${escapeHtml(m.name)}</b>: ${escapeHtml(text)}</span>`;
  for (const x of world.mobs) if ((x instanceof Alien && x.stat !== Stat.Dead) || x instanceof Observer) x.toChat(html, ChatType.Say);
});

// ---- the hive structures ----
export class WeedNode extends Structure {
  override type = "/obj/structure/alien/weeds/node";
  override density = false;
  nextSpread = 0;
  override initialize() {
    super.initialize();
    SSxeno.nodes.add(this);
  }
  spread() {
    const center = this.getTurf();
    if (!center) return;
    for (const t of world.turfsInRange(this, 3)) {
      if (t.density || t.isType("/turf/open/space") || t.contents.some((c) => c.isType("/obj/structure/alien/weeds"))) continue;
      if (Math.max(Math.abs(t.x - center.x), Math.abs(t.y - center.y)) > 3) continue;
      world.spawn("/obj/structure/alien/weeds", t);
      return; // One tile per tick, slow creep
    }
  }
}

export class AlienEgg extends Structure {
  override type = "/obj/structure/alien/egg";
  laidAt = Date.now();
  status: "growing" | "grown" | "burst" = "growing";
  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/alien/egg/burst")) this.status = "burst";
    if (this.isType("/obj/structure/alien/egg/grown")) this.status = "grown";
    SSxeno.eggs.add(this);
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.status === "growing" ? "egg_growing" : this.status === "grown" ? "egg" : "egg_hatched";
  }
  check() {
    if (this.status === "growing" && Date.now() - this.laidAt > 60_000) {
      this.status = "grown";
      this.updateIcon();
    }
    if (this.status !== "grown") return;
    const victim = [...world.mobsInView(this, 1)].find((m): m is Human => m instanceof Human && m.stat !== Stat.Dead && !xenoState.embryos.has(m));
    if (!victim) return;
    this.status = "burst";
    this.updateIcon();
    this.visibleMessage("<span class='danger'>The egg splits open and something leaps out!</span>");
    hug(victim);
  }
}

/** a facehugger latches on. 15 seconds later there's an embryo in there */
function hug(h: Human) {
  // Sealed helmets (STOPSPRESSUREDAMAGE) keep the face safe
  const helmetFlags = (h.slots.head as { clothingFlags?: number } | null)?.clothingFlags ?? 0;
  if (helmetFlags & 2) {
    h.visibleMessage(`<span class='warning'>A facehugger bounces off ${escapeHtml(h.name)}'s helmet!</span>`);
    world.spawn("/obj/item/clothing/mask/facehugger/dead", h.getTurf());
    return;
  }
  const old = h.slots.wear_mask;
  if (old) {
    h.unequip(old, true);
    old.forceMove(h.getTurf());
  }
  const hugger = world.spawn<Item>("/obj/item/clothing/mask/facehugger", null);
  h.equipToSlot(hugger, "wear_mask", true);
  h.visibleMessage(`<span class='userdanger'>A facehugger latches onto ${escapeHtml(h.name)}'s face!</span>`);
  h.knockdown(150);
  log(LogCategory.Attack, `${h.ckey ?? "npc"}/${h.realName} was facehugged`);
  setTimeout(() => {
    if (h.destroyed || h.slots.wear_mask !== hugger) return; // Someone pulled it off in time
    xenoState.embryos.set(h, Date.now());
    // The embryo is an organ in the chest: organ manipulation can take it out
    world.spawn("/obj/item/organ/body_egg/alien_embryo", h);
    h.unequip(hugger, true);
    hugger.qdel();
    world.spawn("/obj/item/clothing/mask/facehugger/dead", h.getTurf());
    h.toChat("<span class='danger'>Your chest feels... strange.</span>");
  }, HUGGER_TIME);
}

export const xenoState = { embryos: new Map<Human, number>() };

class XenoSubsystem extends Subsystem {
  name = "Xenos";
  override wait = 50; // 5 seconds
  nodes = new Set<WeedNode>();
  eggs = new Set<AlienEgg>();
  fire() {
    for (const n of this.nodes) {
      if (n.destroyed) this.nodes.delete(n);
      else if (prob(40)) n.spread();
    }
    for (const e of this.eggs) {
      if (e.destroyed) this.eggs.delete(e);
      else e.check();
    }
    for (const [h, at] of xenoState.embryos) {
      if (h.destroyed) {
        xenoState.embryos.delete(h);
        continue;
      }
      const age = Date.now() - at;
      if (age > GESTATION * 0.5 && prob(10)) h.toChat(pick(["<span class='danger'>Your chest hurts.</span>", "<span class='danger'>You feel something moving inside you!</span>", "<span class='danger'>Your stomach cramps.</span>"]));
      if (age >= GESTATION) {
        xenoState.embryos.delete(h);
        for (const c of [...h.contents]) if (c.isType("/obj/item/organ/body_egg/alien_embryo")) c.qdel();
        const t = h.getTurf();
        h.visibleMessage(`<span class='userdanger'>${escapeHtml(h.name)}'s chest bursts open in a spray of gore!</span>`);
        h.adjustBruteLoss(200);
        h.death();
        log(LogCategory.Attack, `${h.ckey ?? "npc"}/${h.realName} was chestbursted`);
        if (t) spawnLarva(t);
      }
    }
  }
}
export const SSxeno = Master.add(new XenoSubsystem());

// Taking the embryo organ out (organ manipulation) ends the pregnancy
world.events.on("organRemoved", (h: Human, o: Atom) => {
  if (o.isType("/obj/item/organ/body_egg/alien_embryo")) xenoState.embryos.delete(h);
});

world.events.on("roundStart", () => xenoState.embryos.clear());

// The random event: a larva crawls out of a vent somewhere
registerEvent({
  id: "alien_infestation",
  name: "Alien Infestation",
  path: "/datum/round_event_control/alien_infestation",
  fallbackWeight: 5,
  minPlayers: 10,
  earliest: 30,
  maxOccurrences: 1,
  run: () => {
    const vents = [...world.atoms.values()].filter((a) => a.isType("/obj/machinery/atmospherics/components/unary/vent_pump") && a.z === world.stationZ);
    const v = vents.length ? pick(vents) : null;
    const t = v?.getTurf();
    if (t) spawnLarva(t);
  },
});

registerType("/mob/living/carbon/alien", Alien);
registerType("/obj/structure/alien/weeds/node", WeedNode);
registerType("/obj/structure/alien/egg", AlienEgg);

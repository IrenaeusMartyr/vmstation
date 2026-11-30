// Wizard events. Ported from modules/events/wizard: once a wizard casts Summon Events, these replace the station's
// ordinary random events. Ghosts become visible, everyone's species gets swapped, pets multiply, people swap places
// or names, everyone becomes briefly invincible, cursed clothing appears on everyone, robes stop being needed, the
// greentext appears, magicarp arrive, the crew gets guns or magic, and a curse of madness strikes
import { world } from "../../engine/world";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Human } from "../mobs/human";
import { HostileAnimal, SimpleAnimal } from "../mobs/simple";
import { Observer } from "../mobs/observer";
import { Carp } from "../mobs/animals/hostiles";
import { registerEvent, SSevents } from "./events";
import { rightAndWrong, curseOfMadness, casterOf, grantSpell } from "../antag/wizard";
import { Apprentice } from "../antag/wizard_summons";
import { dnaOf, applyDna } from "../antag/changeling";
import { applyFantasy } from "../items/fantasy";
import { pollGhosts } from "../ghost_poll";
import { registerUI } from "../ui";
import { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";
import { priorityAnnounce } from "../announce";
import { jsonStrings } from "../strings";
import { pick, prob, shuffle } from "../util";

const NODROP = 2;
const living = () => [...world.mobs].filter((m): m is Human => m instanceof Human && m.stat !== Stat.Dead);
const smokeAt = (h: Human) => typeExists("/obj/effect/particle_effect/smoke") && world.spawn("/obj/effect/particle_effect/smoke", h.getTurf());
const RACE_SWAP = ["human", "lizard", "moth", "fly", "jelly", "plasmaman", "skeleton", "pod", "shadow", "abductor", "golem", "zombie"];

/** set_observer_default_invisibility(0): the dead walk among the living */
let ghostsVisible = false;
function revealGhosts(msg: string) {
  ghostsVisible = true;
  for (const m of world.mobs) if (m instanceof Observer) {
    m.invisibility = 0;
    m.toChat(msg);
  }
}
world.events.on("ghostCreated", (g: Observer) => {
  if (ghostsVisible) g.invisibility = 0;
});
world.events.on("summonGhosts", () => revealGhosts("<span class='warning'>You suddenly feel extremely obvious...</span>"));
world.events.on("summonEvents", () => SSevents.summonEvents());

registerEvent({ id: "wiz_ghost", name: "G-G-G-Ghosts!", path: "/datum/round_event_control/wizard/ghost", fallbackWeight: 3, maxOccurrences: 1, wizard: true, run: () => revealGhosts("<span class='warning'>You suddenly feel extremely obvious...</span>") });

registerEvent({ id: "wiz_race", name: "Race Swap", path: "/datum/round_event_control/wizard/race", fallbackWeight: 2, maxOccurrences: 5, wizard: true, run: () => {
  let species = pick(RACE_SWAP);
  const same = prob(50);
  // Yes, even the dead
  for (const h of world.mobs) {
    if (!(h instanceof Human)) continue;
    world.events.emit("setSpecies", h, species);
    h.toChat("<span class='notice'>You feel somehow... different?</span>");
    if (!same) species = pick(RACE_SWAP);
  }
} });

registerEvent({ id: "wiz_petsplosion", name: "Petsplosion", path: "/datum/round_event_control/wizard/petsplosion", fallbackWeight: 2, maxOccurrences: 1, wizard: true, run: () => {
  const pets = () => [...world.mobs].filter((m): m is SimpleAnimal => m instanceof SimpleAnimal && !(m instanceof HostileAnimal) && m.stat !== Stat.Dead && m.z === world.stationZ);
  const n = pets().length;
  if (!n || n > 100) return;
  // 0 seconds: twice as many, 30 seconds: four times, a minute: eight
  let duped = 0;
  const wave = (i: number) => {
    for (const p of pets()) {
      world.spawn(p.type, p.getTurf());
      if (++duped > 400) return;
    }
    if (i < 2) setTimeout(() => wave(i + 1), 30_000);
  };
  wave(0);
} });

registerEvent({ id: "wiz_shuffleloc", name: "Change Places!", path: "/datum/round_event_control/wizard/shuffleloc", fallbackWeight: 2, maxOccurrences: 5, wizard: true, run: () => {
  // Not into space or the wizard's den
  const mobs = shuffle(living().filter((h) => h.z === world.stationZ));
  const spots = shuffle(mobs.map((h) => h.getTurf()!));
  mobs.forEach((h, i) => spots[i] && h.forceMove(spots[i]));
  for (const h of living()) smokeAt(h);
} });

registerEvent({ id: "wiz_shufflenames", name: "Change Faces!", path: "/datum/round_event_control/wizard/shufflenames", fallbackWeight: 4, maxOccurrences: 5, wizard: true, run: () => {
  const mobs = shuffle(living());
  const names = shuffle(mobs.map((h) => h.realName));
  mobs.forEach((h, i) => {
    h.realName = names[i];
    h.name = names[i];
  });
  for (const h of living()) smokeAt(h);
} });

registerEvent({ id: "wiz_invincible", name: "Invincibility", path: "/datum/round_event_control/wizard/invincible", fallbackWeight: 3, maxOccurrences: 5, wizard: true, run: () => {
  for (const h of living()) {
    // 100 ticks of absolute invincibility (barring gibs)
    h.reagents?.add("/datum/reagent/medicine/adminordrazine", 40);
    h.toChat("<span class='notice'>You feel invincible, nothing can hurt you!</span>");
  }
} });

/** Fashion disasters: the same cursed outfit on everyone, stuck on */
const CURSED_SETS: Record<string, [string, string][]> = {
  wizardmimic: [["wear_suit", "/obj/item/clothing/suit/wizrobe"], ["shoes", "/obj/item/clothing/shoes/sandal/magic"], ["head", "/obj/item/clothing/head/wizard"]],
  bigfatdoobie: [["wear_mask", "/obj/item/clothing/mask/cigarette/rollie/trippy"]],
  boxing: [["wear_mask", "/obj/item/clothing/mask/luchador"], ["gloves", "/obj/item/clothing/gloves/boxing"]],
  voicemodulators: [["wear_mask", "/obj/item/clothing/mask/chameleon"]],
  catgirls2015: [["head", "/obj/item/clothing/head/kitty"]],
};
registerEvent({ id: "wiz_cursed_items", name: "Cursed Items", path: "/datum/round_event_control/wizard/cursed_items", fallbackWeight: 3, maxOccurrences: 3, wizard: true, run: () => {
  const set = pick(Object.keys(CURSED_SETS));
  const spaceworthy = set !== "voicemodulators";
  for (const h of living()) {
    // #savetheminers
    if ((spaceworthy && h.z !== world.stationZ) || h.getTurf()?.isType("/turf/open/space") || h.species?.id === "plasmaman") continue;
    if (set === "catgirls2015" && h.antags.has("wizard")) continue;
    if (set === "catgirls2015") h.gender = "female";
    for (const [slot, path] of CURSED_SETS[set]) {
      if (!typeExists(path)) continue;
      const old = h.slots[slot as keyof typeof h.slots] as Item | null;
      if (old) {
        h.unequip(old, true);
        old.forceMove(h.getTurf());
      }
      const it = world.spawn<Item>(path, h);
      it.name = `cursed ${it.name}`;
      it.itemFlags |= NODROP;
      h.equipToSlot(it, slot as Parameters<Human["equipToSlot"]>[1], true);
    }
    h.updateIcon();
  }
  for (const h of living()) smokeAt(h);
} });

registerEvent({ id: "wiz_robeless", name: "Robeless Casting", path: "/datum/round_event_control/wizard/robelesscasting", fallbackWeight: 2, maxOccurrences: 1, wizard: true, run: () => {
  for (const h of living()) {
    const c = casterOf(h);
    if (!c.spells.size) continue;
    for (const id of c.spells.keys()) c.robeless.add(id);
    h.toChat("<span class='notice'>You suddenly feel like you never needed those garish robes in the first place...</span>");
  }
} });

registerEvent({ id: "wiz_greentext", name: "Greentext", path: "/datum/round_event_control/wizard/greentext", fallbackWeight: 4, maxOccurrences: 1, wizard: true, run: () => {
  const candidates = [...world.players].map((p) => p.mob).filter((m): m is Human => m instanceof Human);
  if (!candidates.length) return;
  const h = pick(candidates);
  world.spawn("/obj/item/greentext", h.getTurf());
  h.toChat("<font color='green'>The mythical greentext appear at your feet! Pick it up if you dare...</font>");
} });
/** The greentext: hold it to the end and you win. Drop it and everyone can tell */
export class Greentext extends Item {
  override type = "/obj/item/greentext";
  holders = new Set<Human>();
  override equipped(user: import("../../engine/mob").Mob, slot: string) {
    super.equipped(user, slot);
    if (!(user instanceof Human)) return;
    user.toChat("<font color='green'>So long as you leave this place with greentext in hand you know will be happy...</font>");
    if (user.antags.size) user.toChat("<span class='warning'>... so long as you still perform your other objectives that is!</span>");
    this.holders.add(user);
    user.color = "#00FF00";
  }
  override dropped(user: import("../../engine/mob").Mob) {
    super.dropped(user);
    if (user instanceof Human && this.holders.has(user)) {
      user.toChat("<span class='warning'>A sudden wave of failure washes over you...</span>");
      user.color = "#FF0000"; // Ya blew it
    }
  }
}

registerEvent({ id: "wiz_magicarp", name: "Magicarp", path: "/datum/round_event_control/wizard/magicarp", fallbackWeight: 1, maxOccurrences: 1, wizard: true, run: () => {
  priorityAnnounce("Unknown magical entities have been detected near the station, please stand-by.", "Lifesign Alert");
  setTimeout(() => {
    for (const l of world.atoms.values()) {
      if (!l.isType("/obj/effect/landmark/carpspawn")) continue;
      world.spawn(prob(5) ? "/mob/living/simple_animal/hostile/carp/ranged/chaos" : "/mob/living/simple_animal/hostile/carp/ranged", l.getTurf());
    }
  }, (40 + Math.floor(Math.random() * 20)) * 2000);
} });
const MAGICARP_BOLTS = ["/obj/item/projectile/magic/change", "/obj/item/projectile/magic/animate", "/obj/item/projectile/magic/resurrection", "/obj/item/projectile/magic/death", "/obj/item/projectile/magic/teleport", "/obj/item/projectile/magic/door", "/obj/item/projectile/magic/aoe/fireball", "/obj/item/projectile/magic/spellblade", "/obj/item/projectile/magic/arcane_barrage"];
/** Magicarp: 50% magic, 50% carp. Chaos magicarp pick a new bolt every shot */
export class Magicarp extends Carp {
  override type = "/mob/living/simple_animal/hostile/carp/ranged";
  override initialize() {
    super.initialize();
    this.projectiletype = pick(MAGICARP_BOLTS);
  }
  override shoot(t: import("../../engine/atom").Atom) {
    if (this.isType("/mob/living/simple_animal/hostile/carp/ranged/chaos")) this.projectiletype = pick(MAGICARP_BOLTS);
    super.shoot(t);
  }
}

registerEvent({ id: "wiz_summonguns", name: "Summon Guns", path: "/datum/round_event_control/wizard/summonguns", fallbackWeight: 1, maxOccurrences: 1, wizard: true, run: () => rightAndWrong("guns", null) });
registerEvent({ id: "wiz_summonmagic", name: "Summon Magic", path: "/datum/round_event_control/wizard/summonmagic", fallbackWeight: 1, maxOccurrences: 1, wizard: true, run: () => rightAndWrong("magic", null) });
registerEvent({ id: "wiz_madness", name: "Curse of Madness", path: "/datum/round_event_control/wizard/madness", fallbackWeight: 1, wizard: true, run: () => {
  const truths = (jsonStrings<{ redpill_questions?: string[] }>("redpill.json").redpill_questions ?? ["Are you real?"]);
  curseOfMadness(null, pick(truths));
} });

// ---- the rest of the 2019 wizard events ----
registerEvent({ id: "wiz_blobies", name: "Zombie Outbreak", path: "/datum/round_event_control/wizard/blobies", fallbackWeight: 3, maxOccurrences: 3, wizard: true, run: () => {
  for (const m of [...world.mobs]) if (m instanceof Human && m.stat === Stat.Dead && m.getTurf()) world.spawn("/mob/living/simple_animal/hostile/blob/blobspore", m.getTurf());
} });
registerEvent({ id: "wiz_improvedcasting", name: "Improved Casting", path: "/datum/round_event_control/wizard/improvedcasting", fallbackWeight: 3, maxOccurrences: 4, wizard: true, run: () => {
  for (const m of world.mobs) {
    if (!(m instanceof Human)) continue;
    const c = casterOf(m);
    if (!c.spells.size || c.spellLevel >= 4) continue;
    c.spellLevel++;
    m.toChat(`<span class='notice'>Your spells feel ${["", "efficient", "quickened", "free", "instant"][c.spellLevel]}!</span>`);
  }
} });
registerEvent({ id: "wiz_shuffleminds", name: "Change Minds!", path: "/datum/round_event_control/wizard/shuffleminds", fallbackWeight: 1, maxOccurrences: 3, wizard: true, run: () => {
  // Basically a mass ranged mindswap. The wizards are spared
  const bodies = shuffle(living().filter((h) => h.stat === Stat.Conscious && !h.antags.has("wizard") && [...world.players].some((p) => p.mob === h)));
  while (bodies.length > 1) {
    const a = bodies.pop()!;
    const b = bodies.pop()!;
    const pa = [...world.players].find((p) => p.mob === a);
    const pb = [...world.players].find((p) => p.mob === b);
    pa?.setMob(b);
    pb?.setMob(a);
  }
  for (const h of living()) smokeAt(h);
} });
registerEvent({ id: "wiz_imposter", name: "Imposter Wizard", path: "/datum/round_event_control/wizard/imposter", fallbackWeight: 1, maxOccurrences: 1, wizard: true, run: () => void (async () => {
  for (const w of living().filter((h) => h.antags.has("wizard"))) {
    const ghosts = await pollGhosts("Would you like to be an imposter wizard?", 15);
    const p = ghosts.length ? pick(ghosts) : null;
    if (!p || w.destroyed) return;
    smokeAt(w);
    const twin = world.spawn<Human>("/mob/living/carbon/human", w.getTurf());
    applyDna(twin, dnaOf(w));
    const old = p.mob;
    p.setMob(twin);
    if (old && old !== twin && old.isType("/mob/dead")) old.qdel();
    const imp = new Imposter(twin, w, "imposter");
    imp.onGain();
    imp.greet();
    twin.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 100 });
    log(LogCategory.Game, `${twin.ckey} is an imposter of the wizard ${w.realName}`);
  }
})() });
/** The imposter: the wizard's twin, dressed the same, here to confuse the crew */
export class Imposter extends Apprentice {
  override name = "Wizard Imposter";
  override equip() {
    const h = this.body!;
    const m = this.master;
    for (const slot of ["ears", "w_uniform", "shoes", "wear_suit", "head", "back"] as const) {
      const it = m.slots[slot];
      if (!it) continue;
      const copy = world.spawn<Item>(it.type, h.getTurf());
      if (!h.equipToSlot(copy, slot, true)) copy.qdel();
    }
    // Operation: fly off and scare people
    for (const id of ["teleport", "blink", "jaunt"]) grantSpell(h, id);
  }
  override greet() {
    this.body?.toChat("<b>You are an imposter! Trick and confuse the crew to misdirect malice from your handsome original!</b>");
    this.objectives.forEach((o, i) => this.body?.toChat(`<b>Objective #${i + 1}</b>: ${o.explanation}`));
  }
}
registerEvent({ id: "wiz_rpgloot", name: "RPG Loot", path: "/datum/round_event_control/wizard/rpgloot", fallbackWeight: 3, maxOccurrences: 1, wizard: true, run: () => {
  // It's time to minmax your gear
  let scrollChance = 0;
  for (const a of [...world.atoms.values()]) {
    if (!(a instanceof Item) || a.destroyed) continue;
    applyFantasy(a);
    if (!a.isType("/obj/item/storage")) continue;
    const box = a as Item & { storageSlots?: number; storageInsert?(i: Item, u: null, silent: boolean): boolean };
    if (prob(scrollChance) && a.contents.length < (box.storageSlots ?? 7) && !a.invisibility) {
      const scroll = world.spawn<Item>("/obj/item/upgradescroll", a.getTurf());
      if (!box.storageInsert?.(scroll, null, true)) scroll.qdel();
      scrollChance = Math.max(0, scrollChance - 100);
    }
    scrollChance += 25;
  }
  if (!rpgLootActive) world.events.on("atomSpawned", lootSpawned);
  rpgLootActive = true;
} });
/** GLOB.rpg_loot_items: everything made from now on gets rolled too */
let rpgLootActive = false;
world.events.on("roundStart", () => {
  if (rpgLootActive) world.events.removeListener("atomSpawned", lootSpawned);
  rpgLootActive = false;
});
function lootSpawned(a: unknown) {
  if (a instanceof Item && !a.destroyed) applyFantasy(a);
}
registerEvent({ id: "wiz_possession", name: "Possessing G-G-G-Ghosts!", path: "/datum/round_event_control/wizard/possession", fallbackWeight: 2, maxOccurrences: 5, wizard: true, run: () => {
  for (const p of world.players) {
    const g = p.mob;
    if (!(g instanceof Observer)) continue;
    grantGhostPowers(g);
    g.toChat("You suddenly feel a welling of new spooky powers...");
  }
} });
const booReady = new WeakMap<Observer, number>();
function grantGhostPowers(g: Observer) {
  g.addAction({ id: "ghost_boo", name: "Boo!", icon: "icons/mob/actions/actions_spells", state: "boo", use: () => {
    if ((booReady.get(g) ?? 0) > Date.now()) return;
    const t = g.getTurf();
    const light = t ? [...world.turfsInRange(t, 1)].flatMap((n) => n.contents).find((c) => c.isType("/obj/machinery/light")) as (Item & { flicker?(): void }) | undefined : undefined;
    if (!light) return;
    light.flicker?.();
    booReady.set(g, Date.now() + 60_000);
  } });
  g.addAction({ id: "ghost_possess", name: "Possess!", icon: "icons/mob/actions/actions_spells", state: "mindswap", use: () => {
    const options = [...world.mobs].filter((m): m is Living => m instanceof Living && m.stat !== Stat.Dead && !!m.getTurf() && ![...world.players].some((p) => p.mob === m) && !m.isType("/mob/living/carbon/human/dummy"));
    g.client?.openWindow({ id: "picker:possess", kind: "picker", title: "Your new life begins today!", width: 320, height: 380, data: { ui: "ghostpossess", action: "possess", arg: "target", options: options.slice(0, 200).map((m) => ({ id: String(m.id), name: `${m.name} (${m.getTurf()?.area.name ?? "?"})` })) } });
  } });
}
registerUI("ghostpossess", (p, _action, params) => {
  const g = p.mob;
  const target = world.get(Number(params.target));
  if (!(g instanceof Observer) || !(target instanceof Living) || target.stat === Stat.Dead) return;
  if (target.isType("/mob/living/simple_animal/hostile/megafauna")) return g.toChat("<span class='warning'>This creature is too powerful for you to possess!</span>");
  if ([...world.players].some((x) => x.mob === target)) return g.toChat("<span class='warning'>Someone has taken this body while you were choosing!</span>");
  p.setMob(target);
  if (target instanceof SimpleAnimal) target.faction = ["neutral"];
  g.qdel();
  log(LogCategory.Game, `${p.ckey} possessed ${target.name} as a ghost`);
});

registerType("/obj/item/greentext", Greentext);
registerType("/mob/living/simple_animal/hostile/carp/ranged", Magicarp);

// the wizard federation sends its regards. ported from modules/antagonists/wizard + modules/spells.
// spellbook with the classics: fireball, magic missile, blink, teleport, smoke, disintegrate, knock,
// mutate, ethereal jaunt. EI NATH!
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob, MobAction } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { AntagDatum } from "./antag";
import { registerMode } from "../gamemodes/modes";
import { equipOutfit, landmarks } from "../jobs";
import { explosion } from "../explosion";
import { fireProjectile } from "../combat/weapons";
import { registerUI } from "../ui";
import { Airlock } from "../machinery/doors";
import { Closet } from "../objects/structures";
import { log, LogCategory } from "../../log";
import { pick, rand, shuffle } from "../util";
import { namesFile } from "../strings";
import type { Player } from "../../net/player";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";

interface Spell {
  id: string;
  name: string;
  desc: string;
  cost: number;
  cooldown: number; // seconds
  icon: string;
  invocation: string;
  /** targeted spells use the next click */
  targeted?: boolean;
  cast(user: Human, target: Atom | null): void;
}

const SPELLS: Spell[] = [
  { id: "fireball", name: "Fireball", desc: "Fires an explosive fireball at a target. Considered a classic among all wizards.", cost: 2, cooldown: 6, icon: "fireball", invocation: "ONI SOMA", targeted: true,
    cast(u, t) { if (t) { const p = fireProjectile("/obj/item/projectile/magic/aoe/fireball", u.getTurf()!, t, u); if (!p) explosion(t, 0, 1, 2, 2); } } },
  { id: "missile", name: "Magic Missile", desc: "Fires several, slow moving, magic projectiles at nearby targets.", cost: 2, cooldown: 20, icon: "magicm", invocation: "FORTI GY AMA",
    cast(u) { for (const m of world.mobsInView(u, 7)) if (m !== u && m instanceof Living && m.stat !== Stat.Dead) { m.knockdown(30); m.adjustFireLoss(10); m.toChat("<span class='danger'>You're hit by a magic missile!</span>"); } } },
  { id: "blink", name: "Blink", desc: "Randomly teleports you a short distance.", cost: 2, cooldown: 2, icon: "blink", invocation: "",
    cast(u) { const t = u.getTurf()!; for (let i = 0; i < 20; i++) { const d = world.turfAt(t.x + rand(-6, 6), t.y + rand(-6, 6), t.z); if (d && !d.isBlocked()) { u.forceMove(d); break; } } } },
  { id: "teleport", name: "Teleport", desc: "Teleports you to an area of your selection.", cost: 2, cooldown: 60, icon: "spell_teleport", invocation: "SCYAR NILA",
    cast(u) { u.client?.openWindow({ id: "picker:wiztele", kind: "picker", title: "Teleport where?", width: 300, height: 420, data: { ui: "wizspell", action: "teleport", arg: "area", options: [...world.areas.values()].filter((a) => a.turfs.some((t) => t.z === world.stationZ)).map((a) => ({ id: a.type, name: a.name })).sort((a, b) => a.name.localeCompare(b.name)) } }); } },
  { id: "smoke", name: "Smoke", desc: "Spawns a cloud of choking smoke at your location.", cost: 1, cooldown: 12, icon: "smoke", invocation: "",
    cast(u) { for (const m of world.mobsInView(u, 3)) if (m !== u && m instanceof Living) { m.eyeBlind = Math.max(m.eyeBlind, 5); m.adjustOxyLoss(5); } } },
  { id: "disintegrate", name: "Disintegrate", desc: "Charges your hand with an unholy energy that can be used to cause a touched victim to violently explode.", cost: 2, cooldown: 60, icon: "gib", invocation: "EI NATH!!", targeted: true,
    cast(u, t) { if (t instanceof Living && world.adjacent(u, t)) { log(LogCategory.Attack, `${u.ckey} disintegrated ${t.ckey ?? "npc"}/${t.name}`); t.gib(); } else u.toChat("<span class='warning'>You need to be next to them!</span>"); } },
  { id: "knock", name: "Knock", desc: "Opens nearby doors and closets.", cost: 1, cooldown: 10, icon: "knock", invocation: "AULIE OXIN FIERA",
    cast(u) { for (const a of world.inRange(u, 3)) { if (a instanceof Airlock) { a.unbolt(); a.open(true); } if (a instanceof Closet) { a.locked = false; a.open(null); } } } },
  { id: "mutate", name: "Mutate", desc: "Causes you to turn into a hulk and gain laser vision for a short while.", cost: 1, cooldown: 40, icon: "mutate", invocation: "BIRUZ BENNAR",
    cast(u) { u.traits.add(Trait.Hulk); u.addTimer(() => u.traits.delete(Trait.Hulk), 300); u.toChat("<span class='notice'>You feel strong!</span>"); } },
  { id: "jaunt", name: "Ethereal Jaunt", desc: "Turns your form ethereal, temporarily making you invisible and able to pass through walls.", cost: 2, cooldown: 30, icon: "jaunt", invocation: "",
    cast(u) { u.invisibility = 60; u.density = false; u.traits.add(Trait.Jaunting); u.addTimer(() => { u.invisibility = 0; u.density = true; u.traits.delete(Trait.Jaunting); }, 50); } },
];

/** who knows which spells. wizards, scroll readers and the odd spell implant all go through here */
interface Caster {
  spells: Map<string, number>; // id -> ready at (ms)
  pending: Spell | null;
  /** spells that work without the robe (implants, some scrolls) */
  robeless: Set<string>;
}
const casters = new WeakMap<Human, Caster>();
export function casterOf(h: Human): Caster {
  let c = casters.get(h);
  if (!c) casters.set(h, (c = { spells: new Map(), pending: null, robeless: new Set() }));
  return c;
}
export const spellById = (id: string) => SPELLS.find((s) => s.id === id) ?? null;
export const spellIds = () => SPELLS.map((s) => s.id);
export function knowsSpell(h: Human, id: string) {
  return casters.get(h)?.spells.has(id) ?? false;
}
export function grantSpell(h: Human, id: string, robeless = false) {
  const s = spellById(id);
  if (!s) return false;
  const c = casterOf(h);
  if (robeless) c.robeless.add(id);
  if (c.spells.has(id)) return true;
  c.spells.set(id, 0);
  h.addAction({ id: `spell_${s.id}`, name: s.name, icon: "icons/mob/actions/actions_spells", state: s.icon, use: () => castSpell(h, s) } as MobAction);
  return true;
}
export function revokeSpell(h: Human, id: string) {
  const c = casters.get(h);
  if (!c?.spells.delete(id)) return;
  c.robeless.delete(id);
  h.removeAction(`spell_${id}`);
}
function castSpell(u: Human, s: Spell) {
  if (u.stat !== Stat.Conscious) return;
  const c = casterOf(u);
  const ready = c.spells.get(s.id) ?? 0;
  if (Date.now() < ready) {
    u.toChat(`<span class='notice'>${escapeHtml(s.name)} is still recharging.</span>`);
    return;
  }
  // no robes, no magic. the original rule
  if (!c.robeless.has(s.id) && !(u.slots.wear_suit?.isType("/obj/item/clothing/suit/wizrobe") || u.slots.wear_suit?.isType("/obj/item/clothing/suit/space/hardsuit/wizard")) && s.id !== "blink") {
    u.toChat("<span class='warning'>I don't feel strong enough without my robe.</span>");
    return;
  }
  if (s.targeted) {
    c.pending = s;
    u.toChat(`<span class='notice'>Click a target for ${escapeHtml(s.name)}. (Click yourself to cancel.)</span>`);
    return;
  }
  finishSpell(u, s, null);
}
function finishSpell(u: Human, s: Spell, target: Atom | null) {
  if (s.invocation) u.say(s.invocation);
  s.cast(u, target);
  casterOf(u).spells.set(s.id, Date.now() + s.cooldown * 1000);
  log(LogCategory.Attack, `${u.ckey} cast ${s.name}${target ? ` at ${target.name}` : ""}`);
}

export class Wizard extends AntagDatum {
  override id = "wizard";
  override name = "Wizard";
  override roleColor = "#7b2cbf";
  points = 10;
  get spells(): Map<string, number> {
    return this.body ? casterOf(this.body).spells : new Map();
  }
  override onGain() {
    super.onGain();
    this.rollObjectives(2);
  }
  learn(s: Spell) {
    if (this.body) grantSpell(this.body, s.id);
  }
  cast(s: Spell) {
    if (this.body) castSpell(this.body, s);
  }
  finish(s: Spell, target: Atom | null) {
    if (this.body) finishSpell(this.body, s, target);
  }
}

/** targeted spells eat the next click (hooked from click.ts via the event) */
world.events.on("preClick", (user: Mob, target: Atom, result: { handled: boolean }) => {
  if (!(user instanceof Human)) return;
  const c = casters.get(user);
  if (!c?.pending) return;
  const s = c.pending;
  c.pending = null;
  result.handled = true;
  if (target === user) return;
  finishSpell(user, s, target);
});

export class Spellbook extends Item {
  override type = "/obj/item/spellbook";
  ownerCkey: string | null = null;
  override attackSelf(user: Mob) {
    const w = user instanceof Human ? (user.antags.get("wizard") as Wizard | undefined) : undefined;
    if (!w) {
      user.toChat("<span class='warning'>You glance at the book. It seems to be written in gibberish.</span>");
      return;
    }
    user.client?.openWindow({ id: "spellbook", kind: "spellbook", title: "Spell Book", width: 460, height: 520, data: bookData(w) });
  }
}
function bookData(w: Wizard) {
  return { points: w.points, spells: SPELLS.map((s) => ({ id: s.id, name: s.name, desc: s.desc, cost: s.cost, cooldown: s.cooldown, owned: w.spells.has(s.id) })) };
}
registerUI("spellbook", (p, action, params) => {
  const u = p.mob;
  const w = u instanceof Human ? (u.antags.get("wizard") as Wizard | undefined) : undefined;
  if (!w || action !== "learn") return;
  const s = SPELLS.find((x) => x.id === params.id);
  if (!s || w.spells.has(s.id) || w.points < s.cost) return;
  w.points -= s.cost;
  w.learn(s);
  p.updateWindow("spellbook", bookData(w));
});
registerUI("wizspell", (p, action, params) => {
  const u = p.mob;
  if (action !== "teleport" || !(u instanceof Human) || !u.antags.has("wizard")) return;
  const area = world.areas.get(String(params.area));
  const t = area?.turfs.filter((x) => !x.isBlocked());
  if (t?.length) {
    u.say("SCYAR NILA");
    u.forceMove(pick(t));
  }
});

registerType("/obj/item/spellbook", Spellbook);

registerMode("wizard", () => ({
  name: "wizard",
  publicName: "secret",
  minPlayers: 20,
  probability: 4,
  postSetup(crew: Player[]) {
    const p = shuffle(crew.filter((x) => x.prefs.beSpecial.includes("wizard") && !x.roleBans.has("wizard")))[0];
    if (!p) return;
    const spot = landmarks("/obj/effect/landmark/start/wizard")[0]?.getTurf() ?? landmarks("/obj/effect/landmark/wizard")[0]?.getTurf();
    if (!spot) return;
    const old = p.mob;
    const h = world.spawn<Human>("/mob/living/carbon/human", spot);
    h.realName = h.name = `${pick(namesFile("wizardfirst"))} ${pick(namesFile("wizardsecond"))}`;
    p.setMob(h);
    old?.qdel();
    equipOutfit(h, "/datum/outfit/wizard");
    const book = world.spawn<Spellbook>("/obj/item/spellbook", spot);
    h.putInHands(book);
    const w = new Wizard(h);
    w.onGain();
    w.greet();
    h.toChat("<span class='notice'>Use your spellbook to learn spells, then teleport to the station. Remember: you need your robe and hat to cast most spells.</span>");
  },
  announce() {
    world.broadcast("<b>The current game mode is - Wizard!</b><br><b>There is a <span class='danger'>SPACE WIZARD</span> on the station. You can't let him achieve his objective!</b>");
  },
}));

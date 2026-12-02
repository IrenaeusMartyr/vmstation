// What each mutation actually does. Ported from datums/mutations/*.dm. the data (names, difficulty,
// instability, flavour text) comes from the typetree; the behaviour lives here, one small table entry each
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob, MobAction } from "../../engine/mob";
import { Item } from "../../engine/item";
import { create } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Carbon, Human, randomName } from "../mobs/human";
import { Living } from "../mobs/living";
import { Radio } from "../radio";
import { fireProjectile } from "../combat/weapons";
import { runEmote } from "../emotes";
import { Trait } from "../../engine/traits";
import { getDNA, hasDNA, setDNA, MutClass, easyRandmut, randmutI, Quality, type MutationInst } from "./dna";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";
import { Stat } from "../../engine/mob";

interface Effect {
  gain?(h: Carbon, m: MutationInst): void;
  lose?(h: Carbon, m: MutationInst): void;
  life?(h: Carbon, m: MutationInst): void;
  speech?(text: string, m: MutationInst): string;
  /** a spell-like power on the action bar */
  power?: { name: string; icon: string; cooldown: number; targeted?: boolean; use(h: Carbon, target: Atom | null, m: MutationInst): void };
}
const FX: Record<string, Effect> = {};
const say = (h: Carbon, t: string) => h.say(t);

// ---- body ----
FX.epilepsy = { life(h, m) {
  if (h.stat === Stat.Conscious && prob(1 * m.synchronizer)) {
    h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} starts having a seizure!</span>`, "<span class='userdanger'>You have a seizure!</span>", undefined, h);
    h.unconscious(200 * m.power);
    h.jitteriness = 1000 * m.power;
    h.addTimer(() => (h.jitteriness = 10), 90);
  }
} };
FX.cough = { life(h, m) {
  if (h.stat === Stat.Conscious && prob(5 * m.synchronizer)) {
    for (const it of [h.getActiveHeld(), h.getInactiveHeld()]) if (it) h.dropItem(it);
    runEmote(h, "cough", false);
  }
} };
FX.paranoia = { life(h) {
  if (h.stat === Stat.Conscious && prob(5)) {
    runEmote(h, "scream", false);
    if (prob(25)) h.toChat(`<span class='warning'>${pick(["Something is watching you.", "You hear footsteps behind you.", "They're coming.", "Did that shadow just move?"])}</span>`);
  }
} };
FX.dwarfism = {
  gain(h) { h.traits.add(Trait.Dwarf); h.scaleY = 0.8; h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} suddenly shrinks!</span>`, "<span class='notice'>Everything around you seems to grow..</span>", undefined, h); },
  lose(h) { h.traits.delete(Trait.Dwarf); h.scaleY = 1; h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} suddenly grows!</span>`, "<span class='notice'>Everything around you seems to shrink..</span>", undefined, h); },
};
FX.gigantism = {
  gain(h) { h.scaleY = 1.25; h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} suddenly grows!</span>`, "<span class='notice'>Everything around you seems to shrink..</span>", undefined, h); },
  lose(h) { h.scaleY = 1; h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} suddenly shrinks!</span>`, "<span class='notice'>Everything around you seems to grow..</span>", undefined, h); },
};
FX.clumsy = { gain: (h) => void h.traits.add(Trait.Clumsy), lose: (h) => void h.traits.delete(Trait.Clumsy) };
FX.tourettes = { life(h, m) {
  if (h.stat === Stat.Conscious && prob(10 * m.synchronizer) && Date.now() > h.stunnedUntil) {
    h.stun(200);
    if (prob(33)) runEmote(h, "twitch", false);
    else say(h, `${prob(50) ? ";" : ""}${pick(["SHIT", "PISS", "FUCK", "CUNT", "COCKSUCKER", "MOTHERFUCKER", "TITS"])}`);
  }
} };
FX.deaf = { life: (h) => void (h.earDeaf = Math.max(h.earDeaf, 3)) };
FX.blind = { gain: (h) => void h.traits.add(Trait.Blind), lose: (h) => void h.traits.delete(Trait.Blind) };
// become_nearsighted(GENETIC_MUTATION): the impaired overlay unless the glasses correct it (quirks.ts)
FX.nearsight = { gain: (h) => h.becomeNearsighted("genetic_mutation"), lose: (h) => h.cureNearsighted("genetic_mutation") };
FX.mute = { gain: (h) => void h.traits.add(Trait.Mute), lose: (h) => void h.traits.delete(Trait.Mute) };
FX.glow = {
  gain(h, m) { h.lightRange = 1.5 + m.power - 1; h.lightColor = h instanceof Human ? h.mutantColor || "#ffffff" : "#ffffff"; },
  lose(h) { h.lightRange = 0; },
};
FX.strong = {};
FX.insulated = { gain: (h) => void h.traits.add(Trait.ShockImmune), lose: (h) => void h.traits.delete(Trait.ShockImmune) };
FX.fire = { life(h, m) {
  const d = getDNA(h);
  if (prob((1 + (100 - d.stability) / 10) * m.synchronizer)) {
    h.adjustFireStacks(2 * m.power);
    h.igniteMob();
  }
} };
FX.badblink = { life(h, m) {
  const st = m as MutationInst & { warp?: number };
  st.warp = (st.warp ?? 0) + 0.25 * m.energy;
  if (!prob(st.warp)) return;
  const t = h.getTurf();
  if (!t) return;
  h.visibleMessage(`<span class='warning'>${pick([`With a sickening 720-degree twist of their back, ${escapeHtml(h.name)} vanishes into thin air.`, `${escapeHtml(h.name)} does a jump to the left, a step to the right, and warps out of reality.`, `One moment, you see ${escapeHtml(h.name)}. The next, ${escapeHtml(h.name)} is gone.`])}</span>`, "<span class='userdanger'>You feel a wave of nausea as you fall through reality!</span>", undefined, h);
  const dist = (10 + Math.floor(Math.random() * 6)) * m.power;
  for (let i = 0; i < 20; i++) {
    const d = world.turfAt(t.x + Math.floor(Math.random() * (dist * 2 + 1)) - dist, t.y + Math.floor(Math.random() * (dist * 2 + 1)) - dist, t.z);
    if (d && !d.isBlocked()) { h.forceMove(d); break; }
  }
  h.disgust += m.synchronizer * st.warp * dist;
  st.warp = 0;
  h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} appears out of nowhere!</span>`);
} };
FX.acidflesh = { life(h) {
  if (!prob(25)) return;
  const st = h as Carbon & { acidMsg?: number };
  if (Date.now() > (st.acidMsg ?? 0)) { h.toChat("<span class='danger'>Your acid flesh bubbles...</span>"); st.acidMsg = Date.now() + 20_000; }
  if (prob(15)) {
    h.adjustFireLoss(5 + Math.floor(Math.random() * 6));
    h.visibleMessage(`<span class='warning'>${escapeHtml(h.name)}'s skin bubbles and pops.</span>`, "<span class='userdanger'>Your bubbling flesh pops! It burns!</span>", undefined, h);
    h.playSound("sound/weapons/sear.ogg", 50, true);
  }
} };
FX.spastic = { life(h) {
  if (h.stat === Stat.Conscious && prob(15)) {
    // Original status_effect/spasms: random swing, random step, random throw
    const t = h.getTurf()?.getStep(pick([1, 2, 4, 8]));
    if (t && prob(50)) h.step(pick([1, 2, 4, 8]));
    else h.toChat("<span class='warning'>Your arm spasms!</span>");
  }
} };
FX.extrastun = { gain: (h) => void ((h as Carbon & { tripMod?: number }).tripMod = 2), lose: (h) => void ((h as Carbon & { tripMod?: number }).tripMod = 1) };
FX.radioactive = { life(h, m) {
  for (const o of world.mobsInView(h, 3)) if (o instanceof Living && o !== h) {
    const d = Math.max(1, Math.max(Math.abs(o.x - h.x), Math.abs(o.y - h.y)));
    o.radiation += (20 * m.power) / d;
  }
} };
FX.hulk = {
  gain(h) { for (const t of [Trait.Hulk, Trait.StunImmune, Trait.PushImmune]) h.traits.add(t); },
  lose(h) { for (const t of [Trait.Hulk, Trait.StunImmune, Trait.PushImmune]) h.traits.delete(t); },
  life(h) {
    if (h.health < 0) {
      getDNA(h).remove("hulk");
      h.toChat("<span class='danger'>You suddenly feel very weak.</span>");
    }
  },
  speech: (t) => `${t.replace(/\./g, "!")}!!`.toUpperCase(),
};
FX.space_adaptation = {
  gain(h) { h.traits.add(Trait.ResistCold); h.traits.add(Trait.ResistLowPressure); },
  lose(h) { h.traits.delete(Trait.ResistCold); h.traits.delete(Trait.ResistLowPressure); },
};
// TRAIT_THERMAL_VISION and TRAIT_XRAY_VISION, read by update_sight()
FX.thermal = {
  gain(h) { h.traits.add("thermal_vision" as Trait); h.updateSight(); },
  lose(h) { h.traits.delete("thermal_vision" as Trait); h.updateSight(); },
};
FX["thermal/x_ray"] = {
  gain(h) { h.traits.add("xray_vision" as Trait); h.updateSight(); },
  lose(h) { h.traits.delete("xray_vision" as Trait); h.updateSight(); },
};
FX.chameleon = {
  gain: (h) => void (h.alpha = 204),
  lose: (h) => void (h.alpha = 255),
  life(h) {
    const st = h as Carbon & { chamPos?: string };
    const here = `${h.x},${h.y},${h.z}`;
    if (st.chamPos !== here) {
      st.chamPos = here;
      h.alpha = 204;
    } else h.alpha = Math.max(0, h.alpha - 25);
  },
};
FX.antenna = {
  gain(h) {
    const r = world.spawn<Radio & { internal?: boolean }>("/obj/item/radio/headset", h);
    r.name = "internal antenna";
    r.internal = true;
  },
  lose(h) {
    for (const c of [...h.contents]) if ((c as Radio & { internal?: boolean }).internal) c.qdel();
  },
};
FX.race = {
  gain(h) { if (h instanceof Human) monkeyize(h); },
  lose(h) { if (!(h instanceof Human)) humanize(h); },
};
FX.bad_dna = { gain(h) {
  if (prob(95)) {
    if (prob(50)) easyRandmut(h, Quality.Negative | Quality.MinorNegative);
    else randmutI(h);
  } else easyRandmut(h, Quality.Positive);
  getDNA(h).remove("bad_dna");
} };

// ---- speech ----
FX.nervousness = { life: (h) => void (prob(10) && (h.stuttering = Math.max(10, h.stuttering))) };
FX.wacky = { speech: (t) => `<span class='sans'>${t}</span>` };
const SMILE: [string, string][] = [["stupid", "smart"], ["retard", "genius"], ["unrobust", "robust"], ["dumb", "smart"], ["awful", "great"], ["horrible", "fun"], ["terrible", "terribly fun"],
  ["terrifying", "wonderful"], ["gross", "cool"], ["disgusting", "amazing"], ["loser", "winner"], ["useless", "useful"], ["oh god", "cheese and crackers"], ["jesus", "gee wiz"], ["weak", "strong"],
  ["kill", "hug"], ["murder", "tease"], ["ugly", "beautiful"], ["douchebag", "nice guy"], ["nerd", "smart guy"], ["moron", "fun person"], ["it's loose", "everything is fine"], ["idiot", "genius"],
  ["fat", "thin"], ["beer", "water with ice"], ["drink", "water"], ["i hate you", "you're mean"], ["shit", "shiz"], ["crap", "poo"], ["ass", "butt"], ["damn", "dang"]];
const swapWords = (t: string, list: [string, string][]) => list.reduce((s, [a, b]) => s.replace(new RegExp(`\\b${a.replace(/'/g, "'")}\\b`, "gi"), b), t);
FX.smile = { speech: (t) => swapWords(t, SMILE) };
FX.unintelligible = { speech: (t) => t.split(" ").map((w) => (prob(50) ? w.split("").sort(() => Math.random() - 0.5).join("") : w)).join(" ") };
FX.swedish = { speech: (t) => `${t.replace(/w/g, "v").replace(/W/g, "V").replace(/j/g, "y").replace(/a/g, () => pick(["å", "ä", "æ", "a"])).replace(/bo/g, "bjo").replace(/o/g, () => pick(["ö", "ø", "o"]))}${prob(30) ? " Bork bork bork!" : ""}` };
const CHAV: [string, string][] = [["looking at", "gawpin' at"], ["great", "bangin'"], ["man", "mate"], ["friend", "mate"], ["what", "wot"], ["drink", "wet"], ["get", "giz"], ["what", "wot"], ["no thanks", "wuddent fukken do one"], ["i don't know", "wot mate"], ["no", "naw"], ["robust", "chin"], [" hi ", " how what how "], ["hello", "sup bruv"], ["kill", "bang"], ["murder", "bang"], ["windows", "windies"], ["window", "windy"], ["break", "do"], ["your", "yer"], ["security", "coppers"]];
FX.chav = { speech: (t) => `${swapWords(t, CHAV)}${prob(30) ? pick([", mate", ", innit"]) : ""}` };
const ELVIS: [string, string][] = [["i'm not", "I ain't"], ["girl", pick(["honey", "baby", "baby doll"])], ["man", pick(["son", "buddy", "brother", "pal", "friendo"])], ["out of", "outta"], ["thank you", "thank you, thank you very much"], ["what are you", "whatcha"], ["yes", pick(["sure", "yea"])], ["muh valids", "my kicks"]];
FX.elvis = { speech: (t) => swapWords(t, ELVIS), life(h) { if (prob(15) && h.stat === Stat.Conscious) h.visibleMessage(pick([`${escapeHtml(h.name)} shakes their hips.`, `${escapeHtml(h.name)} curls their lip.`])); } };
FX.stoner = { speech: (t) => `${t.toLowerCase().replace(/[.!?]+$/, "")}... ${prob(50) ? "man" : "dude"}`, life(h) { h.drunkenness = Math.max(h.drunkenness, 5); } };

// ---- powers (action buttons) ----
const ray = (h: Carbon, target: Atom | null, proj: string) => {
  if (!target) return;
  fireProjectile(typeExists(proj) ? proj : "/obj/item/projectile/beam", h.getTurf()!, target, h);
};
FX.cryokinesis = { power: { name: "Cryobeam", icon: "icebeam", cooldown: 15, targeted: true, use: (h, t) => ray(h, t, "/obj/item/projectile/temp/cryo") } };
FX.firebreath = { power: { name: "Fire Breath", icon: "fireball0", cooldown: 60, targeted: true, use(h, t) {
  if (h instanceof Human && h.slots.wear_mask?.isType("/obj/item/clothing/mask")) return h.toChat("<span class='warning'>You can't breathe fire with your mouth covered!</span>");
  h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} breathes fire!</span>`);
  ray(h, t, "/obj/item/projectile/magic/aoe/fireball/firebreath");
} } };
FX.geladikinesis = { power: { name: "Create Snow", icon: "snow", cooldown: 5, use(h) {
  const it = world.spawn<Item>(typeExists("/obj/item/stack/sheet/mineral/snow") ? "/obj/item/stack/sheet/mineral/snow" : "/obj/item/toy/snowball", h.getTurf());
  h.putInHands(it);
} } };
FX.telepathy = { power: { name: "Transmit", icon: "telepathy", cooldown: 0, targeted: true, use(h, t) {
  if (!(t instanceof Living) || t === h) return h.toChat("<span class='warning'>You need to pick someone to talk to.</span>");
  h.client?.openWindow({ id: `tele${h.id}`, kind: "textinput", title: "Telepathy", width: 320, height: 170, data: { ui: "telepathy", action: "send", arg: "text", extra: { t: t.id }, prompt: `What do you wish to whisper to ${t.name}?`, maxLength: 200 } });
} } };
FX.mindreader = { power: { name: "Mindread", icon: "mindread", cooldown: 5, targeted: true, use(h, t) {
  if (!(t instanceof Living)) return;
  if (t.stat === Stat.Dead) return h.toChat(`<span class='boldnotice'>${escapeHtml(t.name)} is dead!</span>`);
  h.toChat(`<span class='boldnotice'>You plunge into ${escapeHtml(t.name)}'s mind...</span>`);
  if (prob(20)) t.toChat("<span class='danger'>You feel something foreign enter your mind.</span>");
  const said = (t as Living & { recentSpeech?: string[] }).recentSpeech ?? [];
  if (said.length) h.toChat(`<span class='boldnotice'>You catch some drifting memories of their past conversations...</span><br><span class='notice'>${said.slice(-3).map((s) => escapeHtml(s)).join("<br>")}</span>`);
  const antags = t instanceof Human ? [...t.antags.values()].map((a) => String((a as { name?: string }).name ?? "?")) : [];
  if (antags.length && prob(50)) h.toChat(`<span class='boldnotice'>You sense something dark: ${escapeHtml(antags.join(", "))}.</span>`);
  h.toChat(`<span class='boldnotice'>You find that their intent is to ${t.intent}...</span>`);
} } };
FX.olfaction = { power: { name: "Remember the Scent", icon: "nose", cooldown: 10, use(h) {
  const held = h.getActiveHeld();
  if (!held) return h.toChat("<span class='warning'>You need to hold an item to sniff it.</span>");
  const who = (held as Item & { lastTouchedBy?: string }).lastTouchedBy;
  const target = who ? [...world.mobs].find((m) => m.ckey === who && m.z === h.z) : null;
  if (!target) return h.toChat("<span class='warning'>You can't make out a scent on that.</span>");
  const dx = target.x - h.x, dy = target.y - h.y;
  h.toChat(`<span class='notice'>You pick up the scent. It leads ${dy > 2 ? "north" : dy < -2 ? "south" : ""}${dx > 2 ? "east" : dx < -2 ? "west" : ""}${Math.abs(dx) <= 2 && Math.abs(dy) <= 2 ? "... right here" : ""}.</span>`);
} } };
FX.void = { life(h) { if (prob(0.5) && h.stat === Stat.Conscious) FX.void.power!.use(h, null, null as never); },
  power: { name: "Convoke Void", icon: "void_magnet", cooldown: 60, use(h) {
    h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} is dragged into the void!</span>`, "<span class='userdanger'>The void swallows you!</span>", undefined, h);
    const t = h.getTurf();
    h.invisibility = 60;
    h.paralyze(100);
    h.addTimer(() => { h.invisibility = 0; if (t) h.forceMove(t); }, 100);
  } } };
FX.shock = { power: { name: "Shock Touch", icon: "zap", cooldown: 10, targeted: true, use(h, t) {
  if (!(t instanceof Living) || !world.adjacent(h, t)) return h.toChat("<span class='warning'>You need to touch them!</span>");
  if (t.hasTrait(Trait.ShockImmune)) return h.visibleMessage(`<span class='warning'>${escapeHtml(h.name)} fails to electrocute ${escapeHtml(t.name)}!</span>`);
  t.adjustFireLoss(15);
  for (const it of [t.getActiveHeld(), t.getInactiveHeld()]) if (it) t.dropItem(it);
  t.confused += 15;
  h.playSound("sound/weapons/zapbang.ogg", 50, true);
  t.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} electrocutes ${escapeHtml(t.name)}!</span>`, `<span class='userdanger'>${escapeHtml(h.name)} electrocutes you!</span>`, undefined, t);
  log(LogCategory.Attack, `${h.ckey} shock-touched ${t.ckey ?? t.name}`);
} } };
FX.laser_eyes = { power: { name: "Laser Eyes", icon: "lasereyes", cooldown: 2, targeted: true, use: (h, t) => ray(h, t, "/obj/item/projectile/beam/laser") } };
FX.telekinesis = { power: { name: "Telekinesis", icon: "telekinesis", cooldown: 1, targeted: true, use(h, t) {
  // Original attack_tk: grab an item from across the room
  if (!(t instanceof Item) || t.anchored || !t.loc?.isTurf() || !world.inView(h, t, 8)) return h.toChat("<span class='warning'>You can't get a mental grip on that.</span>");
  t.forceMove(h.getTurf());
  h.putInHands(t);
  h.toChat(`<span class='notice'>You pull ${escapeHtml(t.name)} to you with your mind.</span>`);
} } };

// ---- hooking it all up ----
const pending = new WeakMap<Carbon, { m: MutationInst; until: number }>();
world.events.on("mutationGained", (h: Carbon, m: MutationInst) => {
  const fx = FX[m.id];
  fx?.gain?.(h, m);
  if (fx?.power) {
    const p = fx.power;
    let ready = 0;
    h.addAction({ id: `mut_${m.id}`, name: p.name, icon: "icons/mob/actions/actions_genetic", state: p.icon, use: () => {
      if (h.stat !== Stat.Conscious) return;
      if (Date.now() < ready) return h.toChat(`<span class='notice'>${p.name} isn't ready yet.</span>`);
      if (p.targeted) {
        pending.set(h, { m, until: Date.now() + 15_000 });
        return h.toChat(`<span class='notice'>Click a target for ${p.name}.</span>`);
      }
      ready = Date.now() + (p.cooldown * 1000) / m.energy;
      p.use(h, null, m);
    } } as MobAction);
  }
  log(LogCategory.Game, `${h.ckey ?? h.name} gained mutation ${m.id} (${MutClass[m.cls]})`);
});
world.events.on("mutationLost", (h: Carbon, m: MutationInst) => {
  FX[m.id]?.lose?.(h, m);
  if (FX[m.id]?.power) h.removeAction(`mut_${m.id}`);
});
/** targeted powers eat the next click */
world.events.on("preClick", (user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(user instanceof Carbon)) return;
  const p = pending.get(user);
  if (!p || Date.now() > p.until) return;
  pending.delete(user);
  out.handled = true;
  if (target === user) return user.toChat("<span class='notice'>You decide not to.</span>");
  FX[p.m.id]?.power?.use(user, target, p.m);
});
world.events.on("modifySpeech", (mob: Mob, out: { text: string }) => {
  if (!(mob instanceof Carbon) || !hasDNA(mob)) return;
  for (const m of getDNA(mob).mutations) {
    const f = FX[m.id]?.speech;
    if (f) out.text = f(out.text, m);
  }
});

// ---- per life tick: mutation effects, timed mutations, DNA melt, radiation ----
const RAD_MOB_SAFE = 500, RAD_MOB_HAIRLOSS = 800, RAD_MOB_MUTATE = 1250, RAD_MOB_VOMIT = 2000, RAD_MOB_KNOCKDOWN = 2000;
world.events.on("lifeEnvironment", (m: Living) => {
  if (!(m instanceof Carbon)) {
    m.radiation = 0; // Simple animals don't keep rads
    return;
  }
  if (m.stat === Stat.Dead) return;
  if (hasDNA(m)) {
    const d = getDNA(m);
    for (const mu of [...d.mutations]) {
      if (mu.expires && Date.now() > mu.expires) {
        d.remove(mu.id);
        continue;
      }
      FX[mu.id]?.life?.(m, mu);
    }
    if (d.meltingSince && Date.now() - d.meltingSince > 60_000) {
      // Original STATUS_EFFECT_DNA_MELT: your cells give up
      m.visibleMessage(`<span class='danger'>${escapeHtml(m.name)}'s body melts into a puddle of goo!</span>`);
      log(LogCategory.Attack, `${m.ckey ?? m.name} melted from genetic instability`);
      d.meltingSince = 0;
      m.gib();
      return;
    }
  }
  // Original carbon/handle_mutations_and_radiation + species handling
  if (m.radiation <= 0 || m.hasTrait(Trait.RadImmune)) return void (m.radiation = 0);
  const r = m.radiation;
  if (r > RAD_MOB_KNOCKDOWN && prob(1)) {
    runEmote(m, "collapse", false);
    m.paralyze(3);
    m.toChat("<span class='danger'>You feel weak.</span>");
  }
  if (r > RAD_MOB_VOMIT && prob(1) && m instanceof Human) m.vomit(10, true);
  if (r > RAD_MOB_MUTATE && prob(1)) {
    m.toChat("<span class='danger'>You mutate!</span>");
    easyRandmut(m, Quality.Negative | Quality.MinorNegative);
    runEmote(m, "gasp", false);
  }
  if (r > RAD_MOB_HAIRLOSS && prob(15) && m instanceof Human && m.hairStyle !== "Bald") {
    m.toChat("<span class='danger'>Your hair starts to fall out in clumps...</span>");
    m.addTimer(() => { m.hairStyle = "Bald"; m.facialHairStyle = "Shaved"; m.updateIcon(); }, 50);
  }
  m.radiation -= Math.min(m.radiation, 0.5);
  if (m.radiation > RAD_MOB_SAFE) m.adjustToxLoss(Math.log(m.radiation - RAD_MOB_SAFE) * 0.08);
});

// ---- monkeys <-> humans (the race gene) ----
export function monkeyize(h: Human): Carbon | null {
  const t = h.getTurf();
  if (!t || !typeExists("/mob/living/carbon/monkey")) return null;
  const mk = create<Carbon & { storedHuman?: Human }>("/mob/living/carbon/monkey");
  world.register(mk);
  mk.forceMove(t);
  const box = h.loc as (Atom & { occupant?: unknown }) | null;
  mk.initialize();
  mk.name = mk.realName = "monkey";
  for (const it of [...h.held, ...Object.values(h.slots)]) if (it) it.forceMove(t); // Original TR_KEEPITEMS drops it all at your feet
  shareDNA(h, mk);
  mk.storedHuman = h;
  // Transformed inside a scanner/sleeper: the monkey stays in there
  if (box && !box.isTurf()) {
    mk.forceMove(box);
    if (box.occupant === h) box.occupant = mk;
  }
  h.forceMove(mk);
  if (h.client) h.client.setMob(mk);
  else mk.ckey = h.ckey;
  mk.adjustBruteLoss(h.getBruteLoss());
  mk.adjustFireLoss(h.getFireLoss());
  // TR_KEEPVIRUS: the diseases go with them (disease/disease.ts)
  world.events.emit("transferDiseases", h, mk);
  mk.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} transforms into a monkey!</span>`);
  return mk;
}
export function humanize(mk: Carbon & { storedHuman?: Human }) {
  const t = mk.getTurf();
  if (!t) return;
  const box = mk.loc as (Atom & { occupant?: unknown }) | null;
  let h = mk.storedHuman ?? null;
  if (!h || h.destroyed) {
    h = create<Human>("/mob/living/carbon/human");
    world.register(h);
    h.forceMove(t);
    h.initialize();
    h.realName = h.name = randomName(h.gender);
  } else h.forceMove(t);
  if (box && !box.isTurf()) {
    h.forceMove(box);
    if (box.occupant === mk) box.occupant = h;
  }
  shareDNA(mk, h);
  getDNA(h).applyUI();
  world.events.emit("transferDiseases", mk, h);
  if (mk.client) mk.client.setMob(h);
  else h.ckey = mk.ckey;
  h.visibleMessage(`<span class='danger'>${escapeHtml(mk.name)} transforms into a human!</span>`);
  mk.storedHuman = undefined;
  mk.qdel();
}
/** One genome, new body: the dna object moves with them */
function shareDNA(from: Carbon, to: Carbon) {
  const d = getDNA(from);
  d.holder = to;
  setDNA(to, d);
}

import { registerUI } from "../ui";
registerUI("telepathy", (p, _a, params) => {
  const h = p.mob;
  const t = world.get(Number(params.t));
  const text = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 200);
  if (!(h instanceof Carbon) || !(t instanceof Living) || !text || !getDNA(h).has("telepathy")) return;
  h.toChat(`<span class='boldnotice'>You transmit to ${escapeHtml(t.name)}:</span> <span class='notice'>${escapeHtml(text)}</span>`);
  t.toChat(`<span class='boldnotice'>You hear a voice in your head...</span> <span class='notice'>${escapeHtml(text)}</span>`);
  log(LogCategory.Say, `${h.ckey} telepathy to ${t.ckey ?? t.name}: ${text}`);
});

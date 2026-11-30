// Mimes. Ported from modules/spells/spell_types/mime.dm and jobs/job_types/mime.dm: the vow of silence (break it
// and you'll feel bad about it), the Guide to Dank Mimery that teaches one routine (an invisible wall, chair or
// box), and the Guide for Advanced Mimery books for mime traitors: Invisible Blockade and Finger Guns
import { world } from "../engine/world";
import { escapeHtml, type Atom } from "../engine/atom";
import type { Mob, MobAction } from "../engine/mob";
import { Item } from "../engine/item";
import type { Movable } from "../engine/movable";
import { registerType } from "../engine/registry";
import { Human } from "./mobs/human";
import { addMoodEvent, clearMoodEvent } from "./mood";
import { combatHooks } from "./mobs/simple";
import { openUI } from "./ui";

const e = escapeHtml;
const ready = new WeakMap<Mob, Map<string, number>>();

function cooldown(m: Mob, id: string, ds: number) {
  let map = ready.get(m);
  if (!map) ready.set(m, (map = new Map()));
  if ((map.get(id) ?? 0) > world.time) return false;
  map.set(id, world.time + ds);
  return true;
}
function mimeAction(id: string, name: string, state: string, use: (m: Mob) => void): MobAction {
  return { id, name, icon: "icons/mob/actions/actions_mime.dmi", state, bg: "bg_mime", use };
}
/** The routines need the vow */
function needsVow(m: Mob) {
  if (m instanceof Human && m.miming) return true;
  m.toChat("<span class='warning'>You must dedicate yourself to silence first!</span>");
  return false;
}
function invocation(m: Mob, text: string) {
  m.visibleMessage(`<b>${e(m.name)}</b> ${text}`);
}

const ROUTINES: Record<string, MobAction> = {
  wall: mimeAction("mime_wall", "Invisible Wall", "mime", (m) => {
    if (!needsVow(m) || !cooldown(m, "wall", 300)) return;
    invocation(m, "looks as if a wall is in front of them.");
    // conjure with range 0: the wall goes on the mime's own tile, which they can still step off
    const wall = world.spawn<Atom>("/obj/effect/forcefield/mime", m.getTurf());
    wall.addTimer?.(() => wall.qdel(), 300);
  }),
  chair: mimeAction("mime_chair", "Invisible Chair", "chair", (m) => {
    if (!needsVow(m) || !cooldown(m, "chair", 300)) return;
    invocation(m, "pulls out an invisible chair and sits down.");
    const chair = world.spawn<Atom & { buckleMob?(l: Mob, u: Mob): Promise<boolean> }>("/obj/structure/chair/mime", m.getTurf());
    chair.dir = m.dir;
    void chair.buckleMob?.(m, m);
    chair.addTimer?.(() => chair.qdel(), 250);
  }),
  box: mimeAction("mime_box", "Invisible Box", "box", (m) => {
    if (!needsVow(m) || !cooldown(m, "box", 300)) return;
    invocation(m, "moves their hands in the shape of a cube, pressing a box out of the air.");
    const box = world.spawn<Item>("/obj/item/storage/box/mime", m.getTurf());
    m.putInHands(box);
    box.addTimer(() => {
      for (const c of [...box.contents]) (c as Movable).forceMove(box.getTurf());
      box.qdel();
    }, 249);
  }),
  blockade: mimeAction("mime_blockade", "Invisible Blockade", "invisible_blockade", (m) => {
    if (!needsVow(m) || !cooldown(m, "blockade", 600)) return;
    invocation(m, "looks as if a blockade is in front of them.");
    const front = m.getTurf()?.getStep(m.dir);
    if (!front) return;
    const side = m.dir === 1 || m.dir === 2 ? [4, 8] : [1, 2];
    for (const t of [front, front.getStep(side[0]), front.getStep(side[1])]) {
      if (!t || t.density) continue;
      const wall = world.spawn<Atom>("/obj/effect/forcefield/mime/advanced", t);
      wall.addTimer?.(() => wall.qdel(), 300);
    }
  }),
  fingerguns: mimeAction("finger_guns", "Finger Guns", "finger_guns0", (m) => {
    if (!needsVow(m) || !cooldown(m, "fingerguns", 300)) return;
    // Three mimed bullets at whoever is closest in front of us
    const target = world.mobsInView(m, 20).find((x) => x !== m && x.isType("/mob/living"));
    const from = m.getTurf();
    if (!target || !from) return m.toChat("<span class='warning'>There's no one to shoot!</span>");
    invocation(m, "fires their finger gun!");
    for (let i = 0; i < 3; i++) m.addTimer(() => combatHooks.fireProjectile?.("/obj/item/projectile/bullet/mime", from, target, m), i * 2);
  }),
};

/** Speech: make or break the vow (five minute cooldown) */
const SPEECH: MobAction = mimeAction("mime_speak", "Speech", "mime", (m) => {
  if (!(m instanceof Human)) return;
  if (!cooldown(m, "speech", 3000)) return m.toChat(m.miming ? "<span class='warning'>You can't break your vow of silence that fast!</span>" : "<span class='warning'>You'll have to wait before you can give your vow of silence again!</span>");
  m.miming = !m.miming;
  if (m.miming) {
    m.toChat("<span class='notice'>You make a vow of silence.</span>");
    clearMoodEvent(m, "vow");
  } else {
    addMoodEvent(m, "vow", "broken_vow");
    m.toChat("<span class='notice'>You break your vow of silence.</span>");
  }
});

export function grantMimeRoutine(m: Mob, id: keyof typeof ROUTINES) {
  if (m.actions.some((a) => a.id === ROUTINES[id].id)) return;
  m.actions.push(ROUTINES[id]);
  m.updateHud();
}

// The mime's outfit: the vow from the start, and the Speech button
world.events.on("jobEquipped", (h: Mob, title: string) => {
  if (title !== "Mime" || !(h instanceof Human)) return;
  h.miming = true;
  if (!h.actions.some((a) => a.id === SPEECH.id)) h.actions.push(SPEECH);
  h.updateHud();
});

/** Guide to Dank Mimery: teaches one routine, then vanishes */
export class MimeryBook extends Item {
  override type = "/obj/item/book/mimery";
  uiKind = "browse";
  uiSize: [number, number] = [380, 260];
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  uiTitle() {
    return "Guide to Dank Mimery";
  }
  uiData() {
    const link = (label: string, r: string) => `<a href='#' data-act='learn' data-p='${JSON.stringify({ r })}'>${label}</a>`;
    return { html: "<b>Guide to Dank Mimery</b><br>Teaches one of three classic pantomime routines, allowing a practiced mime to conjure invisible objects into corporeal existence.<br>Once you have mastered your routine, this book will have no more to say to you.<br><hr>" + `${link("Invisible Wall", "wall")}<br>${link("Invisible Chair", "chair")}<br>${link("Invisible Box", "box")}<br>` };
  }
  uiCanUse(user: Mob) {
    return user.holds(this) && !user.incapacitated();
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const r = String(params.r);
    if (action !== "learn" || !(r in ROUTINES) || !["wall", "chair", "box"].includes(r)) return false;
    grantMimeRoutine(user, r as keyof typeof ROUTINES);
    user.toChat("<span class='notice'>The book disappears into thin air.</span>");
    this.qdel();
    return true;
  }
}
/** The traitor mime's books (spellbook granters) */
export class AdvancedMimeryBook extends Item {
  override type = "/obj/item/book/granter/spell/mimery_blockade";
  override attackSelf(user: Mob) {
    const id = this.isType("/obj/item/book/granter/spell/mimery_guns") ? "fingerguns" : "blockade";
    if (!(user instanceof Human) || !user.miming) return user.toChat("<span class='warning'>You flip through the pages. Your eyes glaze over... you aren't a real mime, are you?</span>");
    grantMimeRoutine(user, id);
    user.toChat(`<span class='notice'>You learn ${id === "fingerguns" ? "Finger Guns" : "Invisible Blockade"}!</span>`);
    this.qdel();
  }
}

/** The invisible wall: blocks everything (the advanced one lets its mime through) */
export class MimeWall extends Item {
  override type = "/obj/effect/forcefield/mime";
  override anchored = true;
  override density = true;
  override attackHand() {
    return true;
  }
  override canPass(mover: Movable) {
    void mover;
    return false;
  }
}

registerType("/obj/item/book/mimery", MimeryBook);
registerType("/obj/item/book/granter/spell/mimery_blockade", AdvancedMimeryBook);
registerType("/obj/item/book/granter/spell/mimery_guns", AdvancedMimeryBook);
registerType("/obj/effect/forcefield/mime", MimeWall);

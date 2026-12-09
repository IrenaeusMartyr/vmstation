// Station pets. Ported from modules/mob/living/simple_animal/friendly/{pet,dog,cat,mouse}.dm and
// datums/dog_fashion.dm: collars, corgis that wear hats (which change who they are), Ian growing old over the
// rounds, Lisa and the cats having litters, Runtime's family coming back each round, cats splatting mice, and
// mice chewing through live cables
import { MobHolder } from "../drone";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import type { Overlay } from "@vmstation/shared";
import { world } from "../../../engine/world";
import { escapeHtml, ColourPriority, HOLOGRAM_1, type Atom } from "../../../engine/atom";
import { Stat, Intent, type Mob } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import type { Movable } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { resolvedVars, typeExists } from "../../../engine/typetree";
import { SimpleAnimal, Pet } from "../simple";
import { Human } from "../human";
import { Living } from "../living";
import { addMoodEvent } from "../../mood";
import { openUI } from "../../ui";
import { SSticker } from "../../ticker";
import { DATA } from "../../../config";
import { readJson } from "../../../util/json";
import { pick, prob, rand, pThem, pTheir } from "../../util";
import { log, LogCategory } from "../../../log";

const e = escapeHtml;
// Tests get their own folder, so they never touch the real Ian
const NPC_SAVES = process.env.VMSTATION_ENV === "testing" ? path.join(os.tmpdir(), `vmstation-npc-saves-${process.pid}`) : path.join(DATA, "runtime/npc_saves");

function readSave(name: string): Record<string, any> | null {
  try {
    return readJson(path.join(NPC_SAVES, `${name}.json`)) as Record<string, any>;
  } catch {
    return null;
  }
}
function writeSave(name: string, data: unknown) {
  try {
    fs.mkdirSync(NPC_SAVES, { recursive: true });
    fs.writeFileSync(path.join(NPC_SAVES, `${name}.json`), JSON.stringify(data));
  } catch (err) {
    log(LogCategory.Game, `Could not save ${name}: ${(err as Error).message}`);
  }
}

/** A typetree path value: "/path", {$type: "/path"}, or a list/weighted map of them */
function paths(v: unknown): { path: string; weight: number }[] {
  if (!v) return [];
  if (typeof v === "string") return [{ path: v, weight: 1 }];
  if (Array.isArray(v)) return v.flatMap((x) => paths(x));
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.$type === "string") return [{ path: o.$type, weight: 1 }];
    return Object.entries(o).map(([p, w]) => ({ path: p, weight: Number(w) || 1 }));
  }
  return [];
}
function pickWeight(list: { path: string; weight: number }[]) {
  let roll = Math.random() * list.reduce((a, b) => a + b.weight, 0);
  for (const x of list) if ((roll -= x.weight) <= 0) return x.path;
  return list[list.length - 1]?.path;
}

/** The little spin pets do when bapped or dancing */
function spin(m: Mob, dirs = [1, 2, 4, 8, 4, 2, 1, 2]) {
  dirs.forEach((d, i) => m.addTimer(() => void (m.dir = d), i + 1));
}

/** simple_animal.dm make_babies(): a female alone with a male of her species, and fewer than 3 kids around */
export function makeBabies(m: SimpleAnimal & { nextScanTime?: number; childtype?: unknown; animalSpecies?: unknown }): SimpleAnimal | null {
  const kids = paths(m.childtype);
  const species = paths(m.animalSpecies)[0]?.path;
  if (m.gender !== "female" || m.stat !== Stat.Conscious || !kids.length || !species || SSticker.phase !== "playing") return null;
  if ((m.nextScanTime ?? 0) > world.time) return null;
  m.nextScanTime = world.time + 400;
  let partner: Mob | null = null;
  let children = 0;
  for (const o of world.mobsInView(m, 7)) {
    if (o === m || o.stat !== Stat.Conscious) continue;
    if (kids.some((k) => o.isType(k.path))) children++;
    else if (o.isType(species)) {
      if (!o.ckey && (o as Mob & { gender?: string }).gender === "male") partner = o;
    } else if (o instanceof Living && !(o instanceof SimpleAnimal && o.faction.some((f) => m.faction.includes(f)))) return null; // shy
  }
  if (!partner || children >= 3) return null;
  const child = pickWeight(kids);
  return child ? world.spawn<SimpleAnimal>(child, m.getTurf()) : null;
}

/** pet.dm: collars, and a rolled-up newspaper on the nose */
export class PetAnimal extends Pet {
  uniquePet = false;
  pcollar: Item | null = null;
  collarType = "";
  override realName = "";
  override initialize() {
    super.initialize();
    if (!this.realName) this.realName = this.name;
    // Mapped pets with pcollar = TRUE get a collar
    if ((this.pcollar as unknown) === true) {
      this.pcollar = null;
      this.pcollar = world.spawn<Item>("/obj/item/clothing/neck/petcollar", this);
    }
  }
  addCollar(collar: Item, user: Mob) {
    if (this.pcollar || !user.transferItemTo(collar, this)) return;
    this.pcollar = collar;
    user.toChat(`<span class='notice'>You put the ${e(collar.name)} around ${e(this.name)}'s neck.</span>`);
    const tag = (collar as Item & { tagname?: string }).tagname;
    if (tag && !this.uniquePet) this.name = this.realName = tag;
    this.updateIcon();
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/clothing/neck/petcollar") && !this.pcollar) {
      this.addCollar(item, user);
      return true;
    }
    if (item.isType("/obj/item/newspaper")) {
      if (this.stat === Stat.Conscious) {
        user.visibleMessage(`${e(user.name)} baps ${e(this.name)} on the nose with the rolled up ${e(item.name)}.`);
        spin(this);
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  override gib() {
    this.pcollar?.forceMove(this.getTurf());
    this.pcollar = null;
    super.gib();
  }
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (this.pcollar && this.collarType) {
      const dead = this.stat === Stat.Dead ? "_dead" : "";
      out.push({ icon: this.icon, state: `${this.collarType}${dead}collar` }, { icon: this.icon, state: `${this.collarType}${dead}tag` });
    }
    return out;
  }
  /** Heart, purr/yap and a mood boost for petting; harm makes it growl/hiss (dog/cat wuv()) */
  wuv(change: number, user: Mob, happy: string, angry: string) {
    if (this.stat === Stat.Dead) return;
    if (change > 0) {
      if (typeExists("/obj/effect/temp_visual/heart")) world.spawn("/obj/effect/temp_visual/heart", this.getTurf());
      this.visibleMessage(`<span class='emote'><b>${e(this.name)}</b> ${happy}</span>`);
      if (!this.isType("/mob/living/simple_animal/pet/cat/holo")) addMoodEvent(user, String(this.id), "pet_animal", this);
    } else this.visibleMessage(`<span class='emote'><b>${e(this.name)}</b> ${angry}</span>`);
  }
  emoteMe(text: string) {
    this.visibleMessage(`<span class='emote'><b>${e(this.name)}</b> ${e(text)}</span>`);
  }
}

// ---- dogs ----
export class Dog extends PetAnimal {
  override type = "/mob/living/simple_animal/pet/dog";
  nextScanTime = 0;
  childtype: unknown = null;
  animalSpecies: unknown = null;
  override initialize() {
    super.initialize();
    // Claim the first ownerless dog bed in the area
    const area = this.getTurf()?.area;
    if (!area) return;
    for (const a of world.atoms.values()) {
      if (!a.isType("/obj/structure/bed/dogbed") || a.getTurf()?.area !== area) continue;
      const bed = a as Atom & { owner?: Mob | null };
      if (bed.owner) continue;
      bed.owner = this;
      bed.name = `${this.name}'s bed`;
      bed.desc = `${this.name}'s bed! Looks comfy.`;
      break;
    }
  }
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    if (user.intent === Intent.Help) this.wuv(1, user, "yaps happily!", "growls!");
    else if (user.intent === Intent.Harm) this.wuv(-1, user, "yaps happily!", "growls!");
    return r;
  }
  /** Lisa and the pug dance about now and then */
  maybeDance(moves: string[]) {
    if (this.stat !== Stat.Conscious || this.resting || this.buckledTo || !prob(1)) return;
    this.emoteMe(pick(moves));
    spin(this, [1, 2, 4, 8, 4, 2, 1, 2, 4, 8, 4, 2, 1, 2, 4, 8, 4, 2]);
  }
}

const CORGI_SPEAK = ["YAP", "Woof!", "Bark!", "AUUUUUU"];
const CORGI_SPEAK_EMOTE = ["barks", "woofs"];
const CORGI_EMOTE_HEAR = ["barks!", "woofs!", "yaps.", "pants."];
const CORGI_EMOTE_SEE = ["shakes its head.", "chases its tail.", "shivers."];

/** The fashion a hat or backpack gives a corgi: name, desc and new things to say (datums/dog_fashion.dm) */
function fashionOf(item: Item | null): { path: string; vars: Record<string, any> } | null {
  // Items don't carry dog_fashion as a field, so read it from the typetree
  const p = item ? resolvedVars(item.type).dogFashion : null;
  const fp = paths(p)[0]?.path;
  return fp && typeExists(fp) ? { path: fp, vars: resolvedVars(fp) } : null;
}

export class Corgi extends Dog {
  override type = "/mob/living/simple_animal/pet/dog/corgi";
  inventoryHead: Item | null = null;
  inventoryBack: Item | null = null;
  shaved = false;
  nofur = false;
  baseDesc = "";
  uiKind = "browse";
  uiSize: [number, number] = [325, 500];
  override initialize() {
    super.initialize();
    this.baseDesc = this.desc ?? "";
    if (this.isType("/mob/living/simple_animal/pet/dog/corgi/exoticcorgi")) this.addAtomColour(`#${[rand(0, 255), rand(0, 255), rand(0, 255)].map((c) => c.toString(16).padStart(2, "0")).join("")}`, ColourPriority.Fixed);
  }
  override destroy() {
    this.inventoryHead?.qdel();
    this.inventoryHead = null;
    this.inventoryBack?.qdel();
    this.inventoryBack = null;
    super.destroy();
  }
  /** handle_atom_del(): a worn thing deleted comes off */
  override handleAtomDel(A: Atom) {
    if (A === this.inventoryHead) {
      this.inventoryHead = null;
      this.updateFluff();
    }
    if (A === this.inventoryBack) {
      this.inventoryBack = null;
      this.updateFluff();
    }
    super.handleAtomDel(A);
  }
  /** getarmor(): the hat guards the head, the back everything else; with no zone, half of both */
  override getArmor(zone: string | null, kind: string): number {
    const rating = (I: Item | null) => Number((I?.armor as Record<string, number> | null)?.[kind] ?? 0);
    if (zone) return zone === "head" ? rating(this.inventoryHead) : rating(this.inventoryBack);
    return (rating(this.inventoryHead) + rating(this.inventoryBack)) * 0.5;
  }
  canDress() {
    return true;
  }
  /** mob_pickup(): carried in a corgi holder, never on a head */
  override mobPickup(L: Living) {
    const holder = MobHolder.hold(this, "corgi", null, "icons/mob/pets_held_lh", "icons/mob/pets_held_rh", false);
    if (!L.putInHands(holder)) holder.qdel();
    else L.visibleMessage(`<span class='warning'>${e(L.name)} scoops up ${e(this.name)}!</span>`);
  }

  /** Drag the corgi onto yourself to see what it's wearing (show_inv) */
  override mouseDragTo(to: Atom, user: Mob) {
    if (to !== user || !user.adjacent(this) || !(user instanceof Human || user.isType("/mob/living/silicon/robot"))) return super.mouseDragTo(to, user);
    openUI(user, this);
    return true;
  }
  invHtml() {
    const link = (label: string, act: string, slot: string) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify({ slot }))}'>${label}</a>`;
    const slot = (title: string, key: string, item: Item | null) => `<br><b>${title}:</b> ${item ? link(e(item.name), "remove_inv", key) : link("Nothing", "add_inv", key)}`;
    return `<div align='center'><b>Inventory of ${e(this.name)}</b></div><p>${slot("Head", "head", this.inventoryHead)}${slot("Back", "back", this.inventoryBack)}${slot("Collar", "collar", this.pcollar)}`;
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    return { html: this.invHtml() };
  }
  /** Topic(): carbons and cyborgs within reach */
  uiCanUse(user: Mob) {
    return (user.isType("/mob/living/carbon") || user.isType("/mob/living/silicon/robot")) && user.adjacent(this) && !user.incapacitated();
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.canDress()) {
      user.toChat(this.isType("/mob/living/simple_animal/pet/dog/corgi/Lisa") ? `<span class='danger'>${e(this.name)} already has a cute bow!</span>` : `<span class='warning'>You can't fit this on ${e(this.name)}!</span>`);
      return false;
    }
    const slot = String(params.slot);
    if (action === "remove_inv") {
      const item = slot === "head" ? this.inventoryHead : slot === "back" ? this.inventoryBack : slot === "collar" ? this.pcollar : null;
      if (!item) {
        if (slot !== "collar") user.toChat(`<span class='danger'>There is nothing to remove from its ${e(slot)}.</span>`);
        return false;
      }
      item.forceMove(user.getTurf());
      user.putInHands(item);
      if (slot === "head") this.inventoryHead = null;
      else if (slot === "back") this.inventoryBack = null;
      else this.pcollar = null;
      this.updateFluff();
      return true;
    }
    if (action === "add_inv") {
      const held = user.getActiveHeld();
      // add_collar() takes whatever is in the active hand
      if (slot === "collar") {
        if (held) this.addCollar(held, user);
      } else if (slot === "head") this.placeOnHead(held, user);
      else if (slot === "back") this.placeOnBack(held, user);
      this.updateFluff();
      return true;
    }
    return false;
  }
  placeOnHead(item: Item | null, user: Mob | null) {
    // The last thing he ever wears
    if (item?.isType("/obj/item/grenade/c4") && user) {
      item.afterAttack(this, user, true);
      return false;
    }
    if (this.inventoryHead) {
      user?.toChat(`<span class='warning'>You can't put more than one hat on ${e(this.name)}!</span>`);
      return false;
    }
    if (!item) {
      if (user) {
        user.visibleMessage(`${e(user.name)} pets ${e(this.name)}.`, `<span class='notice'>You rest your hand on ${e(this.name)}'s head for a moment.</span>`);
        if (!(this.flags1 & HOLOGRAM_1)) addMoodEvent(user, String(this.id), "pet_animal", this);
      }
      return false;
    }
    if (user && !user.unequip(item, true)) {
      user.toChat(`<span class='warning'>${e(item.name)} is stuck to your hand, you cannot put it on ${e(this.name)}'s head!</span>`);
      return false;
    }
    const fashion = fashionOf(item);
    if (!fashion || !fashion.path.startsWith("/datum/dog_fashion/head")) {
      this.fallsOff(item, user, "head");
      return false;
    }
    if (this.health <= 0) user?.toChat(`<span class='notice'>There is merely a dull, lifeless look in ${e(this.realName)}'s eyes as you put the ${e(item.name)} on ${pThem(this)}.</span>`);
    else if (user) user.visibleMessage(`${e(user.name)} puts ${e(item.name)} on ${e(this.realName)}'s head.  ${e(this.name)} looks at ${e(user.name)} and barks once.`, `<span class='notice'>You put ${e(item.name)} on ${e(this.realName)}'s head.  ${e(this.name)} gives you a peculiar look, then wags ${pTheir(this)} tail once and barks.</span>`, "<span class='italics'>You hear a friendly-sounding bark.</span>");
    item.forceMove(this);
    this.inventoryHead = item;
    this.updateFluff();
    return true;
  }
  placeOnBack(item: Item | null, user: Mob) {
    if (this.inventoryBack) return user.toChat("<span class='warning'>It's already wearing something!</span>"), false;
    if (!item) {
      user.visibleMessage(`${e(user.name)} pets ${e(this.name)}.`, `<span class='notice'>You rest your hand on ${e(this.name)}'s back for a moment.</span>`);
      return false;
    }
    if (!user.unequip(item, true)) {
      user.toChat(`<span class='warning'>${e(item.name)} is stuck to your hand, you cannot put it on ${e(this.name)}'s back!</span>`);
      return false;
    }
    if (item.isType("/obj/item/grenade/c4")) {
      item.afterAttack(this, user, true);
      return false;
    }
    const fashion = fashionOf(item);
    if (!fashion || !fashion.path.startsWith("/datum/dog_fashion/back")) {
      this.fallsOff(item, user, "back");
      return false;
    }
    item.forceMove(this);
    this.inventoryBack = item;
    this.updateFluff();
    return true;
  }
  fallsOff(item: Item, user: Mob | null, where: string) {
    user?.toChat(`<span class='warning'>You set ${e(item.name)} on ${e(this.name)}'s ${where}, but it falls off!</span>`);
    item.forceMove(this.getTurf());
    if (prob(25)) (item as Item & { step(d: number): boolean }).step?.(pick([1, 2, 4, 8]));
    spin(this, [1, 2, 4, 8, 4, 8, 4, this.dir]);
  }
  /** update_corgi_fluff(): back to plain corgi, then whatever the hat and backpack make of it */
  updateFluff() {
    this.name = this.realName;
    this.desc = this.baseDesc;
    this.speak = [...CORGI_SPEAK];
    this.speakEmote = [...CORGI_SPEAK_EMOTE];
    this.emoteHear = [...CORGI_EMOTE_HEAR];
    this.emoteSee = [...CORGI_EMOTE_SEE];
    for (const item of [this.inventoryHead, this.inventoryBack]) {
      const f = fashionOf(item);
      if (!f) continue;
      // New(): REAL_NAME and NAME filled in first, then the subtypes' own touches
      let name = f.vars.name ? String(f.vars.name).replaceAll("REAL_NAME", this.realName) : null;
      let desc = f.vars.desc ? String(f.vars.desc).replaceAll("NAME", name ?? "") : null;
      if (f.path === "/datum/dog_fashion/head/pirate") name = `${pick(["Ol'", "Scurvy", "Black", "Rum", "Gammy", "Bloody", "Gangrene", "Death", "Long-John"])} ${pick(["kibble", "leg", "beard", "tooth", "poop-deck", "Threepwood", "Le Chuck", "corsair", "Silver", "Crusoe"])}`;
      if (f.path === "/datum/dog_fashion/head/ushanka") name = `${pick(["Comrade", "Commissar", "Glorious Leader"])} ${this.realName}`;
      if (f.path === "/datum/dog_fashion/head/sombrero") desc = `You must respect Elder ${this.realName}.`;
      if (name) this.name = name;
      if (desc) this.desc = desc;
      if (Array.isArray(f.vars.emoteSee)) this.emoteSee = f.vars.emoteSee;
      if (Array.isArray(f.vars.emoteHear)) this.emoteHear = f.vars.emoteHear;
      if (Array.isArray(f.vars.speak)) this.speak = f.vars.speak;
      if (Array.isArray(f.vars.speakEmote)) this.speakEmote = f.vars.speakEmote;
    }
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    const dead = this.health <= 0;
    // regenerate_icons(): the fashion's look, else the item's; a dead corgi's lies on its side, upside down
    for (const [item, dy] of [[this.inventoryHead, -8], [this.inventoryBack, -11]] as const) {
      if (!item) continue;
      const f = fashionOf(item);
      const file = f?.vars.iconFile ? String(f.vars.iconFile).replace(/\.dmi$/, "") : null;
      if (!file) continue;
      const state = String(f?.vars.objIconState || item.iconState);
      const alpha = f?.vars.objAlpha || item.alpha;
      const color = f?.vars.objColor || item.color;
      out.push({ icon: file, state, ...(dead ? { dir: 4, py: dy, turn: 180 } : {}), ...(alpha !== undefined && alpha !== 255 ? { alpha: Number(alpha) } : {}), ...(color ? { color: String(color) } : {}) });
    }
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/razor")) {
      if (this.shaved) return user.toChat(`<span class='warning'>You can't shave this corgi, it's already been shaved!</span>`), true;
      if (this.nofur) return user.toChat(`<span class='warning'> You can't shave this corgi, it doesn't have a fur coat!</span>`), true;
      user.visibleMessage(`${e(user.name)} starts to shave ${e(this.name)} using ${e(item.name)}.`, `<span class='notice'>You start to shave ${e(this.name)} using ${e(item.name)}...</span>`);
      void user.doAfter(50, this).then((ok) => {
        if (!ok) return;
        user.visibleMessage(`${e(user.name)} shaves ${e(this.name)}'s hair using ${e(item.name)}.`);
        this.playSound("sound/items/welder2.ogg", 20, true);
        this.shaved = true;
        const base = String(resolvedVars(this.type).iconLiving ?? this.iconLiving);
        this.iconLiving = `${base}_shaved`;
        this.iconDead = `${base}_shaved_dead`;
        this.iconState = this.stat === Stat.Conscious ? this.iconLiving : this.iconDead;
      });
      return true;
    }
    const r = super.attackBy(item, user);
    this.updateFluff();
    return r;
  }
  override death(gibbed = false) {
    super.death(gibbed);
    this.updateIcon();
  }
}

/** Ian: grows a year older every round he survives, and comes back a puppy if he didn't */
export class Ian extends Corgi {
  override type = "/mob/living/simple_animal/pet/dog/corgi/Ian";
  age = 0;
  recordAge = 1;
  memorySaved = false;
  turnsSinceScan = 0;
  movementTarget: Item | null = null;
  override initialize() {
    super.initialize();
    const mem = readSave("Ian");
    this.age = Number(mem?.age ?? 0) || 0;
    this.recordAge = Number(mem?.record_age ?? 1) || 1;
    if (mem?.saved_head && typeExists(String(mem.saved_head))) this.placeOnHead(world.spawn<Item>(String(mem.saved_head), this.getTurf()), null);
    if (this.age === 0) {
      const t = this.getTurf();
      if (t) {
        const pup = world.spawn<Corgi>("/mob/living/simple_animal/pet/dog/corgi/puppy", t);
        pup.name = pup.realName = "Ian";
        pup.gender = "male";
        pup.desc = pup.baseDesc = "It's the HoP's beloved corgi puppy.";
        this.writeMemory(false);
        this.addTimer(() => this.qdel(), 1);
      }
    } else if (this.age === this.recordAge) {
      this.iconState = this.iconLiving = "old_corgi";
      this.iconDead = "old_corgi_dead";
      this.desc = this.baseDesc = `At a ripe old age of ${this.recordAge} Ian's not as spry as he used to be, but he'll always be the HoP's beloved corgi.`;
      this.turnsPerMove = 20;
    }
  }
  writeMemory(dead: boolean) {
    if (dead) writeSave("Ian", { age: 0, record_age: this.recordAge, saved_head: null });
    else writeSave("Ian", { age: this.age + 1, record_age: this.age + 1 > this.recordAge ? this.recordAge + 1 : this.recordAge, saved_head: this.inventoryHead?.type ?? null });
  }
  override death(gibbed = false) {
    if (!this.memorySaved) {
      this.writeMemory(true);
      this.memorySaved = true;
    }
    super.death(gibbed);
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat !== Stat.Conscious || this.resting || this.buckledTo || this.destroyed) return;
    // Food! Chase it, eat it off the floor, beg for it in someone's hand
    if (++this.turnsSinceScan > 5) {
      this.turnsSinceScan = 0;
      const t = this.movementTarget;
      if (t && (t.destroyed || !(t.loc?.isTurf() || t.loc instanceof Human) || this.distTo(t) > 3)) this.movementTarget = null;
      if (!this.movementTarget) {
        for (const a of [...world.inRange(this, 3)]) {
          if (a.isType("/obj/item/reagent_containers/food/snacks") && (a.loc?.isTurf() || a.loc instanceof Human)) {
            this.movementTarget = a as Item;
            break;
          }
        }
      }
      const food = this.movementTarget;
      if (food) {
        for (let i = 0; i < 3; i++) this.addTimer(() => this.stepToward(food), i * 3);
        this.addTimer(() => {
          if (food.destroyed || !this.adjacent(food)) return;
          this.faceAtom(food);
          if (food.loc?.isTurf()) this.eat(food);
          else if (food.loc instanceof Human && prob(20)) this.emoteMe(`stares at ${food.loc.name}'s ${food.name} with a sad puppy-face`);
        }, 7);
      }
    }
    this.maybeDance(["dances around.", "chases its tail!"]);
  }
  eat(food: Item) {
    const snack = food as Item & { bitesize?: number; reagents?: { total: number; remove(p: string, n: number): void } };
    this.visibleMessage(`<span class='notice'>${e(this.name)} takes a bite out of ${e(food.name)}.</span>`);
    if (!snack.reagents || snack.reagents.total <= (snack.bitesize ?? 2)) food.qdel();
    else for (const r of [...(snack.reagents as any).list]) snack.reagents.remove(r.path, (snack.bitesize ?? 2) / (snack.reagents as any).list.length);
    this.adjustBruteLoss(-1);
  }
  distTo(a: Atom) {
    return a.z === this.z ? Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y)) : Infinity;
  }
  stepToward(a: Atom) {
    if (this.destroyed || a.destroyed || this.adjacent(a)) return;
    const dx = Math.sign(a.x - this.x), dy = Math.sign(a.y - this.y);
    const d = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0);
    if (d) this.step(d);
  }
}
// Ian makes it to the end of the round: a year older next time
world.events.on("roundEnd", () => {
  for (const m of world.mobs) if (m instanceof Ian && m.stat !== Stat.Dead && !m.memorySaved) {
    m.writeMemory(false);
    m.memorySaved = true;
  }
});

export class Lisa extends Corgi {
  override type = "/mob/living/simple_animal/pet/dog/corgi/Lisa";
  override canDress() {
    return false;
  }
  override life(seconds: number) {
    super.life(seconds);
    makeBabies(this);
    this.maybeDance(["dances around.", "chases her tail."]);
  }
}

export class Puppy extends Corgi {
  override type = "/mob/living/simple_animal/pet/dog/corgi/puppy";
  override canDress() {
    return false;
  }
}

export class Pug extends Dog {
  override type = "/mob/living/simple_animal/pet/dog/pug";
  override life(seconds: number) {
    super.life(seconds);
    this.maybeDance(["chases its tail."]);
  }
}

/** Nars-Ian devours other pets now and then */
export class NarsIan extends Corgi {
  override type = "/mob/living/simple_animal/pet/dog/corgi/narsie";
  override updateFluff() {
    super.updateFluff();
    this.speak = ["Tari'karat-pasnar!", "IA! IA!", "BRRUUURGHGHRHR"];
    this.speakEmote = ["growls", "barks ominously"];
    this.emoteHear = ["barks echoingly!", "woofs hauntingly!", "yaps in an eldritch manner.", "mutters something unspeakable."];
    this.emoteSee = ["communes with the unnameable.", "ponders devouring some souls.", "shakes."];
  }
  override life(seconds: number) {
    super.life(seconds);
    for (const m of world.mobsInView(this, 1)) {
      if (m === this || !(m instanceof Pet) || !prob(5)) continue;
      this.visibleMessage(`<span class='warning'>${e(this.name)} devours ${e(m.name)}!</span>`, "<span class='cult big bold'>DELICIOUS SOULS</span>");
      this.playSound("sound/magic/demon_attack1.ogg", 75, true);
      this.adjustBruteLoss(-this.maxHealth);
      m.gib();
    }
  }
}

// ---- cats ----
export class Cat extends PetAnimal {
  override type = "/mob/living/simple_animal/pet/cat";
  turnsSinceScan = 0;
  movementTarget: Mouse | null = null;
  nextScanTime = 0;
  childtype: unknown = null;
  animalSpecies: unknown = null;
  catToyCooldowns = new WeakMap<Atom, number>();
  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed) return;
    if (this.stat === Stat.Conscious && !this.buckledTo && !this.client) {
      if (prob(1)) {
        this.emoteMe(pick(["stretches out for a belly rub.", "wags its tail.", "lies down."]));
        this.setResting(true, true);
      } else if (prob(1)) {
        this.emoteMe(pick(["sits down.", "crouches on its hind legs.", "looks alert."]));
        this.setResting(true, true);
      } else if (prob(1)) {
        if (this.resting) {
          this.emoteMe(pick(["gets up and meows.", "walks around.", "stops resting."]));
          this.setResting(false, true);
        } else this.emoteMe(pick(["grooms its fur.", "twitches its whiskers.", "shakes out its coat."]));
      }
    }
    // MICE!
    if (this.loc?.isTurf() && this.stat === Stat.Conscious && !this.resting && !this.buckledTo) {
      for (const m of world.mobsInView(this, 1)) {
        if (m instanceof Mouse && m.stat === Stat.Conscious && this.adjacent(m)) {
          this.emoteMe(`splats ${m.name}!`);
          m.splat();
          this.movementTarget = null;
          break;
        }
      }
      for (const a of [...world.inRange(this, 1)]) {
        if (!a.isType("/obj/item/toy/cattoy")) continue;
        if ((this.catToyCooldowns.get(a) ?? -Infinity) < world.time - 400) {
          this.emoteMe(`bats ${a.name} around with its paw!`);
          this.catToyCooldowns.set(a, world.time);
        }
      }
    }
    const baby = makeBabies(this);
    if (baby) this.onBaby(baby);
    if (this.stat === Stat.Conscious && !this.resting && !this.buckledTo && !this.client && ++this.turnsSinceScan > 5) {
      this.turnsSinceScan = 0;
      const t = this.movementTarget;
      if (t && (t.destroyed || t.stat !== Stat.Conscious || !t.loc?.isTurf() || Math.max(Math.abs(t.x - this.x), Math.abs(t.y - this.y)) > 3)) this.movementTarget = null;
      if (!this.movementTarget) this.movementTarget = (world.mobsInView(this, 3).find((m) => m instanceof Mouse && m.stat === Stat.Conscious && m.loc?.isTurf()) as Mouse | undefined) ?? null;
      const prey = this.movementTarget;
      if (prey) for (let i = 0; i < 3; i++) this.addTimer(() => Ian.prototype.stepToward.call(this as unknown as Ian, prey), i * 3);
    }
  }
  onBaby(_baby: SimpleAnimal) {}
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    if (user.intent === Intent.Help) this.wuv(1, user, "purrs!", "hisses!");
    else if (user.intent === Intent.Harm) this.wuv(-1, user, "purrs!", "hisses!");
    return r;
  }
}

/** Runtime remembers the kittens that made it to the end of the round, and brings them back */
export class Runtime extends Cat {
  override type = "/mob/living/simple_animal/pet/cat/Runtime";
  family: Record<string, number> = {};
  children: SimpleAnimal[] = [];
  catsDeployed = false;
  memorySaved = false;
  override initialize() {
    super.initialize();
    if (prob(5)) {
      this.iconState = this.iconLiving = "original";
      this.iconDead = "original_dead";
    }
    this.family = (readSave("Runtime")?.family as Record<string, number>) ?? {};
  }
  override life(seconds: number) {
    if (!this.catsDeployed && SSticker.phase !== "lobby") this.deployCats();
    super.life(seconds);
  }
  deployCats() {
    this.catsDeployed = true;
    for (const [type, n] of Object.entries(this.family)) {
      if (!typeExists(type)) continue;
      for (let i = 0; i < Math.min(Number(n) || 0, 100); i++) world.spawn(type, this.getTurf());
    }
  }
  override onBaby(baby: SimpleAnimal) {
    this.children.push(baby);
  }
  writeMemory(dead: boolean) {
    const family: Record<string, number> = {};
    if (!dead) {
      for (const c of this.children) {
        if (!c.isType("/mob/living/simple_animal/pet/cat/kitten") || c instanceof Runtime || c.stat !== Stat.Conscious || c.destroyed || !c.z || !c.butcherResults) continue;
        family[c.type] = (family[c.type] ?? 0) + 1;
      }
    }
    writeSave("Runtime", { family });
  }
  override death(gibbed = false) {
    if (!this.memorySaved) {
      this.writeMemory(true);
      this.memorySaved = true;
    }
    super.death(gibbed);
  }
}
world.events.on("roundEnd", () => {
  for (const m of world.mobs) if (m instanceof Runtime && m.stat !== Stat.Dead && !m.memorySaved) {
    m.writeMemory(false);
    m.memorySaved = true;
  }
});

/** Keeki the cak: regenerates, frosts donuts, and you can take a bite */
export class Cak extends Cat {
  override type = "/mob/living/simple_animal/pet/cat/cak";
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat !== Stat.Conscious) return;
    if (this.health < this.maxHealth) this.adjustBruteLoss(-8);
    for (const a of [...world.inRange(this, 1)]) {
      const donut = a as Atom & { isFrosted?: boolean; frostDonut?(): void };
      if (a.isType("/obj/item/reagent_containers/food/snacks/donut") && !donut.isFrosted) donut.frostDonut?.();
    }
  }
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    const reagents = (user as Living & { reagents?: { add(p: string, n: number): void } }).reagents;
    if (user.intent === Intent.Harm && reagents && this.stat === Stat.Conscious) {
      reagents.add("/datum/reagent/consumable/nutriment", 0.4);
      reagents.add("/datum/reagent/consumable/nutriment/vitamin", 0.4);
    }
    return r;
  }
}

// ---- mice ----
export class Mouse extends SimpleAnimal {
  override type = "/mob/living/simple_animal/mouse";
  bodyColor = "";
  chewProbability = 1;
  minPlayers = 15;
  override initialize() {
    super.initialize();
    if (!this.bodyColor) this.bodyColor = pick(["brown", "gray", "white"]);
    this.iconState = this.iconLiving = `mouse_${this.bodyColor}`;
    this.iconDead = `mouse_${this.bodyColor}_dead`;
  }
  splat() {
    this.iconDead = `mouse_${this.bodyColor}_splat`;
    this.death();
  }
  override death(gibbed = false, toast = false) {
    if (this.ckey) return super.death(gibbed);
    const t = this.getTurf();
    super.death(true);
    if (!gibbed && t) {
      const body = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/deadmouse", t);
      body.iconState = this.iconDead;
      body.name = this.name;
      if (toast) {
        body.color = "#3A3A3A";
        body.desc = "It's toast.";
      }
    }
    this.qdel();
  }
  /** Squeak at whoever steps on us (the squeak component), and royal cheese makes a regal rat */
  override crossed(thing: Movable, oldLoc: Atom | null) {
    super.crossed(thing, oldLoc);
    if (thing instanceof Human && this.stat === Stat.Conscious) {
      thing.toChat("<span class='notice'>Squeak!</span>");
      this.playSound("sound/effects/mousesqueek.ogg", 100, true);
    }
    if (thing.isType("/obj/item/reagent_containers/food/snacks/royalcheese")) {
      thing.qdel();
      this.evolve();
    }
  }
  /** handle_automated_action(): cables chewed through, and cheese turned into more mice, or a regal rat */
  override handleAutomatedAction() {
    // Chew cables, but not on a quiet server
    if (prob(this.chewProbability) && world.players.size >= this.minPlayers) {
      const t = this.getTurf();
      const floor = t?.isType("/turf/open/floor") && !(t as typeof t & { intact?: boolean }).intact;
      const cable = floor ? (t!.contents.find((c) => c.isType("/obj/structure/cable")) as Atom & { powernet?: { avail: number } | null } | undefined) : undefined;
      if (cable && prob(15)) {
        if ((cable.powernet?.avail ?? 0) > 0) {
          this.visibleMessage(`<span class='warning'>${e(this.name)} chews through the ${e(cable.name)}. It's toast!</span>`);
          this.playSound("sound/effects/sparks2.ogg", 100, true);
          cable.qdel();
          this.death(false, true);
          return;
        }
        cable.qdel();
        this.visibleMessage(`<span class='warning'>${e(this.name)} chews through the ${e(cable.name)}.</span>`);
      }
    }
    const near = [...world.inRange(this, 1)];
    for (const smallcheese of near) {
      if (!smallcheese.isType("/obj/item/reagent_containers/food/snacks/cheesewedge") || !prob(10)) continue;
      smallcheese.qdel();
      return this.breed(1);
    }
    for (const cheese of near) {
      if (!cheese.isType("/obj/item/reagent_containers/food/snacks/store/cheesewheel") || !prob(10)) continue;
      cheese.qdel();
      return this.breed(5);
    }
    for (const bigcheese of near) {
      if (!bigcheese.isType("/obj/item/reagent_containers/food/snacks/royalcheese")) continue;
      bigcheese.qdel();
      return this.evolve();
    }
  }
  breed(n: number) {
    this.visibleMessage(`<span class='warning'>${e(this.name)} carefully eats the cheese.</span>`);
    for (let i = 0; i < n; i++) world.spawn("/mob/living/simple_animal/mouse", this.getTurf());
  }
  evolve() {
    if (!typeExists("/mob/living/simple_animal/hostile/regalrat")) return;
    const rat = world.spawn<Mob>("/mob/living/simple_animal/hostile/regalrat", this.getTurf());
    this.visibleMessage(`<span class='warning'>${e(this.name)} devours the cheese! He morphs into something... greater!</span>`);
    rat.say("RISE, MY SUBJECTS! REEEEEEEEEEEEEE!");
    const player = [...world.players].find((p) => p.mob === this);
    player?.setMob(rat);
    this.qdel();
  }
}

registerType("/mob/living/simple_animal/pet", PetAnimal);
registerType("/mob/living/simple_animal/pet/dog", Dog);
registerType("/mob/living/simple_animal/pet/dog/corgi", Corgi);
registerType("/mob/living/simple_animal/pet/dog/corgi/Ian", Ian);
registerType("/mob/living/simple_animal/pet/dog/corgi/Lisa", Lisa);
registerType("/mob/living/simple_animal/pet/dog/corgi/puppy", Puppy);
registerType("/mob/living/simple_animal/pet/dog/corgi/narsie", NarsIan);
registerType("/mob/living/simple_animal/pet/dog/pug", Pug);
registerType("/mob/living/simple_animal/pet/cat", Cat);
registerType("/mob/living/simple_animal/pet/cat/Runtime", Runtime);
registerType("/mob/living/simple_animal/pet/cat/cak", Cak);
registerType("/mob/living/simple_animal/mouse", Mouse);

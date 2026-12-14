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
import { Stat, Intent, type Mob, type ClickParams } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import type { Movable } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { initial, resolvedVars, typeExists } from "../../../engine/typetree";
import { ALL_DIRS, NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { SimpleAnimal, Pet } from "../simple";
import { Human } from "../human";
import { Living } from "../living";
import { addMoodEvent } from "../../mood";
import { fullyReplaceCharacterName } from "../naming";
import { DogBed } from "../../objects/structures";
import { prompts } from "../../input";
import { MAX_MESSAGE_LEN } from "../../speech";
import { addSqueak } from "../../components/squeak";
import { currentRoundState } from "../../gamemodes/round_state";
import { Cable } from "../../power/power";
import { Snack } from "../../reagents/containers";
import type { Reagents } from "../../reagents/holder";
import { addWaddling } from "../../components/waddling";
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

/** pet.dm: collars, and a rolled-up newspaper on the nose */
export class PetAnimal extends Pet {
  /** If the mob can be renamed */
  uniquePet = false;
  pcollar: Item | null = null;
  /** If the mob has collar sprites, define them */
  collarType: string | null = null;
  override realName = "";
  override initialize() {
    super.initialize();
    if (!this.realName) this.realName = this.name;
    if (this.pcollar) {
      this.pcollar = world.spawn<Item>("/obj/item/clothing/neck/petcollar", this);
      this.updateIcon();
    }
  }
  override destroy() {
    this.pcollar?.qdel();
    this.pcollar = null;
    super.destroy();
  }
  override handleAtomDel(A: Atom) {
    if (A === this.pcollar) this.pcollar = null;
    super.handleAtomDel(A);
  }
  /** add_collar() */
  addCollar(P: Item | null, user: Mob) {
    if (!P || P.destroyed || this.pcollar) return;
    if (!user.transferItemTo(P, this)) return;
    this.pcollar = P;
    this.updateIcon();
    user.toChat(`<span class='notice'>You put the ${e(P.name)} around ${e(this.name)}'s neck.</span>`);
    const tagname = (P as Item & { tagname?: string | null }).tagname;
    if (tagname && !this.uniquePet) fullyReplaceCharacterName(this, null, tagname);
  }
  override attackBy(O: Item, user: Mob, params?: ClickParams) {
    if (O.isType("/obj/item/clothing/neck/petcollar") && !this.pcollar) {
      this.addCollar(O, user);
      return true;
    }
    if (O.isType("/obj/item/newspaper")) {
      if (!this.stat) {
        user.visibleMessage(`${e(user.name)} baps ${e(this.name)} on the nose with the rolled up ${e(O.name)}.`);
        spin(this);
      }
      return true;
    }
    return super.attackBy(O, user, params);
  }
  override revive(fullHeal = false) {
    const r = super.revive(fullHeal);
    if (r) {
      if (this.collarType) this.collarType = String(initial<string>(this.type, "collarType"));
      this.updateIcon();
    }
    return r;
  }
  override death(gibbed = false) {
    super.death(gibbed);
    if (this.collarType) this.collarType = `${initial<string>(this.type, "collarType")}_dead`;
    this.updateIcon();
  }
  override gib() {
    if (this.pcollar) {
      this.pcollar.forceMove(this.dropLocation());
      this.pcollar = null;
    }
    super.gib();
  }
  /** regenerate_icons() */
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (this.pcollar && this.collarType) out.push({ icon: this.icon, state: `${this.collarType}collar` }, { icon: this.icon, state: `${this.collarType}tag` });
    return out;
  }
}

// ---- dogs ----
export class Dog extends PetAnimal {
  override type = "/mob/living/simple_animal/pet/dog";
  override initialize() {
    super.initialize();
    const dogArea = this.getTurf()?.area;
    if (!dogArea) return;
    for (const D of world.atoms.values()) {
      if (D instanceof DogBed && D.getTurf()?.area === dogArea && !D.owner) {
        D.updateOwner(this);
        break;
      }
    }
  }
  override attackHand(M: Mob) {
    const r = super.attackHand(M);
    if (M.intent === Intent.Help) this.wuv(1, M);
    else if (M.intent === Intent.Harm) this.wuv(-1, M);
    return r;
  }
  /** wuv(): a heart and a good mood for a pat, a growl for a kick, unless the dog is dead */
  wuv(change: number, M: Mob | null) {
    if (!change || !M || this.stat === Stat.Dead) return;
    if (change > 0) {
      world.spawn("/obj/effect/temp_visual/heart", this.loc);
      this.customEmote("yaps happily!");
      addMoodEvent(M, String(this.id), "pet_animal", this);
    } else this.customEmote("growls!");
  }
  /** Lisa and the pug dance about now and then */
  maybeDance(moves: string[]) {
    if (this.stat || this.resting || this.buckledTo || !prob(1)) return;
    this.customEmote(pick(moves));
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
  uiKind = "browse";
  uiSize: [number, number] = [325, 500];
  override initialize() {
    super.initialize();
    this.updateIcon();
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
        this.addCollar(held, user);
        this.updateFluff();
      } else if (slot === "head") this.placeOnHead(held, user);
      else if (slot === "back") this.placeOnBack(held, user);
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
      user.toChat(`<span class='warning'>The ${e(item.name)} is stuck to your hand, you cannot put it on ${e(this.name)}'s head!</span>`);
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
      user.toChat(`<span class='warning'>The ${e(item.name)} is stuck to your hand, you cannot put it on ${e(this.name)}'s back!</span>`);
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
    item.forceMove(this.dropLocation());
    if (prob(25)) item.step(pick(ALL_DIRS));
    spin(this, [1, 2, 4, 8, 4, 8, 4, this.dir]);
  }
  /** update_corgi_fluff(): back to plain corgi, then whatever the hat and backpack make of it */
  updateFluff() {
    this.name = this.realName;
    this.desc = initial<string>(this.type, "desc") ?? "";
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
    this.lightRange = 0;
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
      user.visibleMessage(`${e(user.name)} starts to shave ${e(this.name)} using the ${e(item.name)}.`, `<span class='notice'>You start to shave ${e(this.name)} using the ${e(item.name)}...</span>`);
      void user.doAfter(50, this).then((ok) => {
        if (!ok) return;
        user.visibleMessage(`${e(user.name)} shaves ${e(this.name)}'s hair using the ${e(item.name)}.`);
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
  turnsSinceScan = 0;
  movementTarget: Item | null = null;
  age = 0;
  recordAge = 1;
  memorySaved = false;
  /** saved_head: a path */
  savedHead: string | null = null;
  override initialize() {
    // Parent call must happen first to ensure Ian is not in nullspace when child puppies spawn
    super.initialize();
    this.readMemory();
    if (this.age === 0) {
      const target = this.loc?.getTurf();
      if (target) {
        const P = world.spawn<Corgi>("/mob/living/simple_animal/pet/dog/corgi/puppy", target);
        P.name = "Ian";
        P.realName = "Ian";
        P.gender = "male";
        P.desc = "It's the HoP's beloved corgi puppy.";
        this.writeMemory(false);
        // INITIALIZE_HINT_QDEL
        this.qdel();
      }
    } else if (this.age === this.recordAge) {
      this.iconState = "old_corgi";
      this.iconLiving = "old_corgi";
      this.iconDead = "old_corgi_dead";
      // RIP
      this.desc = `At a ripe old age of ${this.recordAge} Ian's not as spry as he used to be, but he'll always be the HoP's beloved corgi.`;
      this.turnsPerMove = 20;
    }
  }
  /** Read_Memory() */
  readMemory() {
    const json = readSave("Ian");
    if (json) {
      this.age = json.age;
      this.recordAge = json.record_age;
      this.savedHead = json.saved_head;
    }
    if (this.age === null || this.age === undefined) this.age = 0;
    if (this.recordAge === null || this.recordAge === undefined) this.recordAge = 1;
    if (this.savedHead) this.placeOnHead(world.spawn<Item>(this.savedHead, null), null);
  }
  /** Write_Memory() */
  writeMemory(dead: boolean) {
    const fileData: Record<string, unknown> = {};
    if (!dead) {
      fileData.age = this.age + 1;
      fileData.record_age = this.age + 1 > this.recordAge ? this.recordAge + 1 : this.recordAge;
      fileData.saved_head = this.inventoryHead ? this.inventoryHead.type : null;
    } else {
      fileData.age = 0;
      fileData.record_age = this.recordAge;
      fileData.saved_head = null;
    }
    writeSave("Ian", fileData);
  }
  override death(gibbed = false) {
    if (!this.memorySaved) this.writeMemory(true);
    super.death(gibbed);
  }
  /** Life(), both of them: dog.dm defines it twice, the second calling the first */
  override life(seconds: number) {
    if (!this.stat && SSticker.phase === "ending" && !this.memorySaved) {
      this.writeMemory(false);
      this.memorySaved = true;
    }
    super.life(seconds);
    if (this.destroyed) return;
    // Feeding, chasing food, FOOOOODDDD
    if (this.stat || this.resting || this.buckledTo) return;
    if (++this.turnsSinceScan > 5) {
      this.turnsSinceScan = 0;
      if (this.movementTarget && !(this.movementTarget.loc?.isTurf() || this.movementTarget.loc instanceof Human)) {
        this.movementTarget = null;
        this.stopAutomatedMovement = 0;
      }
      if (!this.movementTarget || !world.oview(this, 3).includes(this.movementTarget.loc!)) {
        this.movementTarget = null;
        this.stopAutomatedMovement = 0;
        for (const S of world.oview(this, 3)) {
          if (S instanceof Snack && (S.loc?.isTurf() || S.loc instanceof Human)) {
            this.movementTarget = S;
            break;
          }
        }
      }
      if (this.movementTarget) {
        this.stopAutomatedMovement = 1;
        void this.chaseFood();
        return;
      }
    }
    this.dance();
  }
  /** Three steps to the food, three deciseconds apart, then a bite of it off the floor or a sad look at whoever has it */
  private async chaseFood() {
    const sleep = (ds: number) => new Promise<void>((r) => this.addTimer(r, ds));
    this.stepTo(this.movementTarget!, 1);
    await sleep(3);
    if (this.movementTarget) this.stepTo(this.movementTarget, 1);
    await sleep(3);
    if (this.movementTarget) this.stepTo(this.movementTarget, 1);
    // Not redundant due to sleeps, item can be gone in 6 deciseconds
    const target = this.movementTarget;
    if (target && !target.destroyed && target.loc) {
      const loc = target.loc;
      if (loc.x < this.x) this.dir = WEST;
      else if (loc.x > this.x) this.dir = EAST;
      else if (loc.y < this.y) this.dir = SOUTH;
      else if (loc.y > this.y) this.dir = NORTH;
      else this.dir = SOUTH;
      // Can't reach food through windows
      if (!this.adjacent(target)) return;
      if (loc.isTurf()) target.attackAnimal(this);
      else if (loc instanceof Human && prob(20)) this.customEmote(`stares at ${loc.name}'s ${target.name} with a sad puppy-face`);
    }
    this.dance();
  }
  private dance() {
    if (!prob(1)) return;
    this.customEmote(pick(["dances around.", "chases its tail!"]));
    spin(this, [1, 2, 4, 8, 4, 2, 1, 2, 4, 8, 4, 2, 1, 2, 4, 8, 4, 2]);
  }
}

export class Lisa extends Corgi {
  override type = "/mob/living/simple_animal/pet/dog/corgi/Lisa";
  turnsSinceScan = 0;
  puppies = 0;
  /** Lisa already has a cute bow! */
  override uiAct(user: Mob, _action: string, _params: Record<string, unknown>) {
    user.toChat(`<span class='danger'>${e(this.name)} already has a cute bow!</span>`);
    return false;
  }
  override life(seconds: number) {
    super.life(seconds);
    this.makeBabies();
    this.maybeDance(["dances around.", "chases her tail."]);
  }
}

export class Puppy extends Corgi {
  override type = "/mob/living/simple_animal/pet/dog/corgi/puppy";
  /** Puppies cannot wear anything */
  override uiAct(user: Mob, _action: string, _params: Record<string, unknown>) {
    user.toChat(`<span class='warning'>You can't fit this on ${e(this.name)}!</span>`);
    return false;
  }
}

/** /mob/living/simple_animal/pet/dog/corgi/puppy/void: void puppies can navigate space */
export class VoidPuppy extends Puppy {
  override type = "/mob/living/simple_animal/pet/dog/corgi/puppy/void";
  processSpacemoveOverride() {
    return true;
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
  override life(seconds: number) {
    super.life(seconds);
    for (const P of [...world.inRange(this, 1)]) {
      if (!(P instanceof PetAnimal) || P === this || !prob(5)) continue;
      this.visibleMessage(`<span class='warning'>${e(this.name)} devours ${e(P.name)}!</span>`, "<span class='cult big bold'>DELICIOUS SOULS</span>");
      this.playSound("sound/magic/demon_attack1.ogg", 75, true);
      this.narsieAct();
      P.gib();
    }
  }
  override updateFluff() {
    super.updateFluff();
    this.speak = ["Tari'karat-pasnar!", "IA! IA!", "BRRUUURGHGHRHR"];
    this.speakEmote = ["growls", "barks ominously"];
    this.emoteHear = ["barks echoingly!", "woofs hauntingly!", "yaps in an eldritch manner.", "mutters something unspeakable."];
    this.emoteSee = ["communes with the unnameable.", "ponders devouring some souls.", "shakes."];
  }
  /** narsie_act() */
  narsieAct() {
    this.adjustBruteLoss(-this.maxHealth);
  }
}

// ---- cats ----
export class Cat extends PetAnimal {
  override type = "/mob/living/simple_animal/pet/cat";
  turnsSinceScan = 0;
  movementTarget: Mouse | null = null;
  /** update_mobility(): a player's cat shows its rest */
  override updateMobility() {
    super.updateMobility();
    if (this.client && this.stat !== Stat.Dead) {
      if (this.resting) {
        this.iconState = `${this.iconLiving}_rest`;
        this.collarType = `${initial<string>(this.type, "collarType")}_rest`;
      } else {
        this.iconState = `${this.iconLiving}`;
        this.collarType = `${initial<string>(this.type, "collarType")}`;
      }
    }
    this.updateIcon();
  }
  override life(seconds: number) {
    if (!this.stat && !this.buckledTo && !this.client) {
      if (prob(1)) {
        this.customEmote(pick(["stretches out for a belly rub.", "wags its tail.", "lies down."]));
        this.iconState = `${this.iconLiving}_rest`;
        this.collarType = `${initial<string>(this.type, "collarType")}_rest`;
        this.setResting(true);
      } else if (prob(1)) {
        this.customEmote(pick(["sits down.", "crouches on its hind legs.", "looks alert."]));
        this.iconState = `${this.iconLiving}_sit`;
        this.collarType = `${initial<string>(this.type, "collarType")}_sit`;
        this.setResting(true);
      } else if (prob(1)) {
        if (this.resting) {
          this.customEmote(pick(["gets up and meows.", "walks around.", "stops resting."]));
          this.iconState = `${this.iconLiving}`;
          this.collarType = `${initial<string>(this.type, "collarType")}`;
          this.setResting(false);
        } else this.customEmote(pick(["grooms its fur.", "twitches its whiskers.", "shakes out its coat."]));
      }
    }
    // MICE!
    if (this.loc?.isTurf() && !this.stat && !this.resting && !this.buckledTo) {
      const near = world.view(this, 1);
      for (const M of near) {
        if (M instanceof Mouse && !M.stat && this.adjacent(M)) {
          this.customEmote(`splats the ${M.name}!`);
          M.splat();
          this.movementTarget = null;
          this.stopAutomatedMovement = 0;
          break;
        }
      }
      for (const T of near) {
        if (!T.isType("/obj/item/toy/cattoy")) continue;
        const toy = T as Item & { cooldown: number };
        if (toy.cooldown < world.time - 400) {
          this.customEmote(`bats the ${toy.name} around with its paw!`);
          toy.cooldown = world.time;
        }
      }
    }
    super.life(seconds);
    if (this.destroyed) return;
    this.makeBabies();
    if (!this.stat && !this.resting && !this.buckledTo) {
      if (++this.turnsSinceScan > 5) {
        this.walkTo(null);
        this.turnsSinceScan = 0;
        if (this.movementTarget && !(this.movementTarget.loc?.isTurf() || this.movementTarget.loc instanceof Human)) {
          this.movementTarget = null;
          this.stopAutomatedMovement = 0;
        }
        if (!this.movementTarget || !world.oview(this, 3).includes(this.movementTarget.loc!)) {
          this.movementTarget = null;
          this.stopAutomatedMovement = 0;
          for (const snack of world.oview(this, 3)) {
            if (snack instanceof Mouse && snack.loc?.isTurf() && !snack.stat) {
              this.movementTarget = snack;
              break;
            }
          }
        }
        if (this.movementTarget) {
          this.stopAutomatedMovement = 1;
          this.walkTo(this.movementTarget, 0, 3);
        }
      }
    }
  }
  override attackHand(M: Mob) {
    const r = super.attackHand(M);
    if (M.intent === Intent.Help) this.wuv(1, M);
    else if (M.intent === Intent.Harm) this.wuv(-1, M);
    return r;
  }
  /** wuv(): a heart, and a good mood unless the cat is a hologram; a hiss for a slap */
  wuv(change: number, M: Mob | null) {
    if (!change || !M || this.stat === Stat.Dead) return;
    if (change > 0) {
      world.spawn("/obj/effect/temp_visual/heart", this.loc);
      this.customEmote("purrs!");
      if (this.flags1 & HOLOGRAM_1) return;
      addMoodEvent(M, String(this.id), "pet_animal", this);
    } else this.customEmote("hisses!");
  }
}

/** Runtime remembers the kittens that made it to the end of the round, and brings them back */
export class Runtime extends Cat {
  override type = "/mob/living/simple_animal/pet/cat/Runtime";
  /** Restored from the save, a count of each child type */
  family: Record<string, number> = {};
  /** Actual mob instances of children */
  children: Mob[] = [];
  catsDeployed = false;
  memorySaved = false;
  override initialize() {
    if (prob(5)) {
      this.iconState = "original";
      this.iconLiving = "original";
      this.iconDead = "original_dead";
    }
    this.readMemory();
    super.initialize();
  }
  override life(seconds: number) {
    if (!this.catsDeployed && SSticker.phase !== "lobby") this.deployTheCats();
    if (!this.stat && SSticker.phase === "ending" && !this.memorySaved) {
      this.writeMemory(false);
      this.memorySaved = true;
    }
    super.life(seconds);
  }
  override makeBabies() {
    const baby = super.makeBabies();
    if (baby) {
      this.children.push(baby);
      return baby;
    }
    return null;
  }
  override death(gibbed = false) {
    if (!this.memorySaved) this.writeMemory(true);
    super.death(gibbed);
  }
  /** Read_Memory() */
  readMemory() {
    const json = readSave("Runtime");
    if (!json) return;
    this.family = json.family ?? {};
  }
  /** Write_Memory() */
  writeMemory(dead: boolean) {
    this.family = {};
    if (!dead) {
      for (const C of this.children) {
        if (!C.isType("/mob/living/simple_animal/pet/cat/kitten")) continue;
        // That last one is a work around for hologram cats
        if (C.isType(this.type) || C.stat || !C.z || !(C as SimpleAnimal).butcherResults) continue;
        this.family[C.type] = (this.family[C.type] ?? 0) + 1;
      }
    }
    writeSave("Runtime", { family: this.family });
  }
  /** Deploy_The_Cats() */
  deployTheCats() {
    this.catsDeployed = true;
    for (const [catType, n] of Object.entries(this.family)) {
      // Limits to about 500 cats, you wouldn't think this would be needed (BUT IT IS)
      if (n > 0) for (let i = 1; i <= Math.min(n, 100); i++) world.spawn(catType, this.loc);
    }
  }
}

/** Keeki the cak: regenerates, frosts donuts, and you can take a bite */
export class Cak extends Cat {
  override type = "/mob/living/simple_animal/pet/cat/cak";
  /** CheckParts(): the brain it was made with is who it becomes */
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    const B = this.contents.find((c) => c.isType("/obj/item/organ/brain")) as (Atom & { brainmob?: Mob | null }) | undefined;
    if (!B || !B.brainmob || !B.brainmob.mind) return;
    B.brainmob.mind.transferTo(this);
    this.toChat("<span class='big bold'>You are a cak!</span><b> You're a harmless cat/cake hybrid that everyone loves. People can take bites out of you if they're hungry, but you regenerate health so quickly that it generally doesn't matter. You're remarkably resilient to any damage besides this and it's hard for you to really die at all. You should go around and bring happiness and free cake to the station!</b>");
    void prompts.text(this, "Name Change", "Enter your name, or press \"Cancel\" to stick with Keeki.", MAX_MESSAGE_LEN).then((newName) => {
      if (!newName) return;
      this.toChat("<span class='notice'>Your name is now <b>\"new_name\"</b>!</span>");
      this.name = newName;
    });
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat) return;
    // Fast life regen
    if (this.health < this.maxHealth) this.adjustBruteLoss(-8);
    // Frosts nearby donuts!
    for (const D of [...world.inRange(this, 1)]) {
      const donut = D as Atom & { isFrosted?: boolean; frostDonut?(): void };
      if (D.isType("/obj/item/reagent_containers/food/snacks/donut") && !donut.isFrosted) donut.frostDonut?.();
    }
  }
  override attackHand(L: Mob) {
    const r = super.attackHand(L);
    const reagents = (L as Living & { reagents?: Reagents | null }).reagents;
    if (L.intent === Intent.Harm && reagents && !this.stat) {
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
    addSqueak(this, { "sound/effects/mousesqueek.ogg": 1 }, 100);
    if (!this.bodyColor) this.bodyColor = pick(["brown", "gray", "white"]);
    this.iconState = this.iconLiving = `mouse_${this.bodyColor}`;
    this.iconDead = `mouse_${this.bodyColor}_dead`;
  }
  splat() {
    this.health = 0;
    this.iconDead = `mouse_${this.bodyColor}_splat`;
    this.death();
  }
  override death(gibbed = false, toast = false) {
    if (this.userkey) return super.death(gibbed);
    const loc = this.loc;
    super.death(true);
    if (!gibbed) {
      const M = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/deadmouse", loc);
      M.iconState = this.iconDead;
      M.name = this.name;
      if (toast) {
        M.addAtomColour("#3A3A3A", ColourPriority.Fixed);
        M.desc = "It's toast.";
      }
    }
    this.qdel();
  }
  /** Squeak! at any human who steps on us, and royal cheese makes a regal rat */
  override crossed(thing: Movable, oldLoc: Atom | null) {
    if (thing instanceof Human && this.stat === Stat.Conscious) thing.toChat(`<span class='notice'><span data-icon='${e(this.icon ?? "")}' data-state='${e(this.iconState ?? "")}'></span> Squeak!</span>`);
    if (thing.isType("/obj/item/reagent_containers/food/snacks/royalcheese")) {
      this.evolve();
      thing.qdel();
    }
    super.crossed(thing, oldLoc);
  }
  /** handle_automated_action(): cables chewed through, and cheese turned into more mice, or a regal rat */
  override handleAutomatedAction() {
    // Don't chew when low players
    if (prob(this.chewProbability) && currentRoundState().joinedPlayers.size >= this.minPlayers) {
      const t = this.getTurf();
      const floor = t?.isType("/turf/open/floor") && !(t as typeof t & { intact?: boolean }).intact;
      const C = floor ? (t!.contents.find((c) => c instanceof Cable) as Cable | undefined) : undefined;
      if (C && prob(15)) {
        if (C.avail()) {
          this.visibleMessage(`<span class='warning'>${e(this.name)} chews through the ${e(C.name)}. It's toast!</span>`);
          this.playSound("sound/effects/sparks2.ogg", 100, true);
          C.deconstruct();
          this.death(false, true);
        } else {
          C.deconstruct();
          this.visibleMessage(`<span class='warning'>${e(this.name)} chews through the ${e(C.name)}.</span>`);
        }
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
  /** evolve(): spawns a new regal rat */
  evolve() {
    const regalrat = world.spawn<Living>("/mob/living/simple_animal/hostile/regalrat", this.loc);
    this.visibleMessage(`<span class='warning'>${e(this.name)} devours the cheese! He morphs into something... greater!</span>`);
    regalrat.say("RISE, MY SUBJECTS! REEEEEEEEEEEEEE!");
    this.mind?.transferTo(regalrat);
    this.qdel();
  }
}

/** /obj/item/reagent_containers/food/snacks/deadmouse: a lizard's favourite meal, butchered on a surface, dipped in fuel */
export class DeadMouse extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/deadmouse";
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.reagents?.has("/datum/reagent/yuck") || this.reagents?.has("/datum/reagent/fuel")) out.push("<span class='warning'>It's dripping with fuel and smells terrible.</span>");
    return out;
  }
  override attackBy(I: Item, user: Mob, params?: ClickParams) {
    if (I.sharpness && user.intent === Intent.Harm) {
      if (this.loc?.isTurf()) {
        world.spawn("/obj/item/reagent_containers/food/snacks/meat/slab/mouse", this.loc);
        user.toChat(`<span class='notice'>You butcher ${e(this.name)}.</span>`);
        this.qdel();
      } else user.toChat(`<span class='warning'>You need to put ${e(this.name)} on a surface to butcher it!</span>`);
      return true;
    }
    return super.attackBy(I, user, params);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: ClickParams) {
    if (proximity && this.reagents && target.isOpenContainer()) {
      // is_open_container will not return truthy if target.reagents doesn't exist
      const targetReagents = (target as Atom & { reagents: Reagents }).reagents;
      const transAmount = this.reagents.maxVolume - this.reagents.total * (4 / 3);
      if (targetReagents.has("/datum/reagent/fuel") && targetReagents.transferTo(this.reagents, transAmount)) {
        user.toChat(`<span class='notice'>You dip ${e(this.name)} into ${e(target.name)}.</span>`);
        this.reagents.transferTo(targetReagents, this.reagents.total);
      } else user.toChat("<span class='warning'>That's a terrible idea.</span>");
      return;
    }
    return super.afterAttack(target, user, proximity, params);
  }
  override onGrind() {
    this.reagents.clear();
  }
}
registerType("/obj/item/reagent_containers/food/snacks/deadmouse", DeadMouse);

/** /mob/living/simple_animal/pet/penguin: waddles */
export class Penguin extends PetAnimal {
  override type = "/mob/living/simple_animal/pet/penguin";
  override initialize() {
    super.initialize();
    addWaddling(this);
  }
}

registerType("/mob/living/simple_animal/pet", PetAnimal);
registerType("/mob/living/simple_animal/pet/dog", Dog);
registerType("/mob/living/simple_animal/pet/dog/corgi", Corgi);
registerType("/mob/living/simple_animal/pet/dog/corgi/Ian", Ian);
registerType("/mob/living/simple_animal/pet/dog/corgi/Lisa", Lisa);
registerType("/mob/living/simple_animal/pet/dog/corgi/puppy", Puppy);
registerType("/mob/living/simple_animal/pet/dog/corgi/puppy/void", VoidPuppy);
registerType("/mob/living/simple_animal/pet/dog/corgi/narsie", NarsIan);
registerType("/mob/living/simple_animal/pet/dog/pug", Pug);
registerType("/mob/living/simple_animal/pet/cat", Cat);
registerType("/mob/living/simple_animal/pet/cat/Runtime", Runtime);
registerType("/mob/living/simple_animal/pet/cat/cak", Cak);
registerType("/mob/living/simple_animal/mouse", Mouse);
registerType("/mob/living/simple_animal/pet/penguin", Penguin);

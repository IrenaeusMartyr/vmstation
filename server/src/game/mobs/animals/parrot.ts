// Parrots, and Poly. Ported from modules/mob/living/simple_animal/parrot.dm: they pick up phrases they hear and
// repeat them (Poly yells at engineering over the radio), perch on consoles and machines, swoop down to steal
// small things from tables and hands, peck whoever hits them (or flee if hurt), and love crackers. Poly remembers
// what it learned and how many shifts it has survived, and sometimes comes back as a ghost
import { twitterize } from "../../twitterize";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { Stat, type Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import type { Movable } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { SimpleAnimal } from "../simple";
import { Living } from "../living";
import { Human } from "../human";
import { Radio, broadcast, FREQS } from "../../radio";
import { RADIO_KEYS } from "../../speech";
import { DATA } from "../../../config";
import { readJson } from "../../../util/json";
import { CARDINALS } from "@vmstation/shared";
import { pick, prob } from "../../util";
import { openUI } from "../../ui";

const e = escapeHtml;
const SMALL = 2;
const SAVES = process.env.VMSTATION_ENV === "testing" ? path.join(os.tmpdir(), `vmstation-npc-saves-${process.pid}`) : path.join(DATA, "runtime/npc_saves");

enum State {
  Perch = "perch",
  Wander = "wander",
  Steal = "steal",
  Attack = "attack",
  Return = "return",
  Flee = "flee",
}

const DESIRED_PERCHES = ["/obj/structure/frame/computer", "/obj/structure/displaycase", "/obj/structure/filingcabinet", "/obj/machinery/teleport", "/obj/machinery/computer", "/obj/machinery/clonepod", "/obj/machinery/dna_scannernew", "/obj/machinery/telecomms", "/obj/machinery/nuclearbomb", "/obj/machinery/particle_accelerator", "/obj/machinery/recharge_station", "/obj/machinery/smartfridge", "/obj/machinery/suit_storage_unit"];
const HEADSETS = ["/obj/item/radio/headset/headset_sec", "/obj/item/radio/headset/headset_eng", "/obj/item/radio/headset/headset_med", "/obj/item/radio/headset/headset_sci", "/obj/item/radio/headset/headset_cargo"];

const held = (m: Mob) => [m.getActiveHeld(), m.getInactiveHeld()].filter((i): i is Item => !!i);

export class Parrot extends SimpleAnimal {
  override type = "/mob/living/simple_animal/parrot";
  state = State.Wander;
  perchUntil = 0;
  speechBuffer: string[] = [];
  speechShuffleRate = 20;
  availableChannels: string[] = [];
  ears: Radio | null = null;
  interest: Atom | null = null;
  perch: Atom | null = null;
  heldItem: Item | null = null;
  iconSit = "parrot_sit";
  parrotDamageUpper = 10;
  lastPos = "";
  stuck = 0;
  override initialize() {
    super.initialize();
    if (!Array.isArray(this.speechBuffer)) this.speechBuffer = [];
    if (!this.ears) this.ears = world.spawn<Radio>(pick(HEADSETS), this);
    if (!this.availableChannels.length) this.updateChannels();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.stat !== Stat.Conscious) out.push(pick(["This parrot is no more.", "This is a late parrot.", "This is an ex-parrot."]));
    return out;
  }
  override death(gibbed = false) {
    this.dropHeldItem(true);
    this.pixelX = this.pixelY = 0;
    super.death(gibbed);
  }
  /** Hear(): half the time, something said nearby goes into the buffer (speech.ts calls this for every listener) */
  heardSpeech(speaker: Atom, text: string) {
    if (speaker === this || this.stat !== Stat.Conscious || !prob(50) || !text?.trim()) return;
    if (this.speechBuffer.length >= 500) this.speechBuffer.splice(Math.floor(Math.random() * this.speechBuffer.length), 1);
    if (!this.speechBuffer.includes(text)) this.speechBuffer.push(text);
  }
  /** Off the radio it's harder to catch: only one phrase in ten sticks */
  heardRadio(speaker: Atom, text: string) {
    if (prob(10)) this.heardSpeech(speaker, text);
  }
  /** available_channels: the radio keys its headset can use */
  updateChannels() {
    const keyOf: Record<string, string> = { Engineering: ":e", Command: ":c", Security: ":s", Science: ":n", Medical: ":m", Supply: ":u", Service: ":v" };
    this.availableChannels = this.ears ? Object.keys(this.ears.channels).map((c) => keyOf[c]).filter(Boolean) : [];
  }
  /** Drag the parrot onto yourself to see its headset (show_inv) */
  mouseDragTo(to: Atom, user: Mob) {
    if (to !== user || !user.adjacent(this) || !(user instanceof Human || user.isType("/mob/living/silicon/robot"))) return false;
    openUI(user, this);
    return true;
  }
  uiKind = "browse";
  uiSize: [number, number] = [325, 500];
  uiTitle() {
    return this.name;
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated() && (user instanceof Human || user.isType("/mob/living/silicon/robot"));
  }
  uiData() {
    const a = this.ears ? `<a href='#' data-act='remove_inv'>${escapeHtml(this.ears.name)}</a>` : "<a href='#' data-act='add_inv'>Nothing</a>";
    return { html: `<div align='center'><b>Inventory of ${escapeHtml(this.name)}</b></div><p><br><b>Headset:</b> ${a}` };
  }
  uiAct(user: Mob, action: string) {
    if (action === "remove_inv") {
      if (!this.ears) return user.toChat("<span class='warning'>There is nothing to remove from its ears!</span>"), false;
      if (this.stat === Stat.Conscious) this.say(`${this.availableChannels.length ? `${pick(this.availableChannels)} ` : ""}BAWWWWWK LEAVE THE HEADSET BAWKKKKK!`);
      this.ears.forceMove(this.getTurf());
      this.ears = null;
      // Its phrases lose their radio keys
      this.speak = this.speak.map((p) => p.replace(/^[:.#]\w\s*/, ""));
      this.updateChannels();
      return true;
    }
    if (action === "add_inv") {
      const item = user.getActiveHeld();
      if (!item) return user.toChat("<span class='warning'>You have nothing in your hand to put on its ears!</span>"), false;
      if (this.ears) return user.toChat("<span class='warning'>It's already wearing something!</span>"), false;
      if (!(item instanceof Radio) || !item.isType("/obj/item/radio/headset")) return user.toChat("<span class='warning'>This object won't fit!</span>"), false;
      if (!user.transferItemTo(item, this)) return false;
      this.ears = item;
      user.toChat(`<span class='notice'>You fit the headset onto ${escapeHtml(this.name)}.</span>`);
      this.updateChannels();
      return true;
    }
    return false;
  }
  /** ":e Check the crystal" goes out on the engineering channel, if we have a headset for it */
  override say(message: string) {
    const m = /^[:.#](\w)\s*(.*)$/.exec(message);
    if (m && this.ears) {
      const channel = RADIO_KEYS[m[1].toLowerCase()];
      const freq = channel ? FREQS[channel] : undefined;
      if (freq) {
        super.say(m[2]);
        broadcast(this.ears, this, m[2], "galactic_common", freq);
        return;
      }
    }
    super.say(m ? m[2] : message);
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat !== Stat.Conscious || this.destroyed) return;
    if (this.pulledBy && this.state !== State.Wander) {
      this.iconState = this.iconLiving;
      this.state = State.Wander;
      this.pixelX = this.pixelY = 0;
      return;
    }
    // Every so often a learned phrase replaces one it already knew
    if (this.speechBuffer.length && prob(this.speechShuffleRate)) {
      if (this.speak.length) this.speak.splice(Math.floor(Math.random() * this.speak.length), 1);
      this.speak.push(pick(this.speechBuffer));
    }
  }
  override aiTick() {
    // Chatter comes from SimpleAnimal; movement is our own state machine
    const wander = this.wander;
    this.wander = 0;
    super.aiTick();
    this.wander = wander;
    if (this.client || this.stat !== Stat.Conscious || this.incapacitated() || !this.loc?.isTurf() || this.buckledTo) return;
    this.handleMovement();
  }
  inView(a: Atom | null) {
    return !!a && !a.destroyed && world.inView(this, a, 7);
  }
  handleMovement() {
    switch (this.state) {
      case State.Perch: {
        if (this.perch && this.perch.getTurf() !== this.getTurf()) {
          this.state = this.inView(this.perch) ? State.Return : State.Wander;
          this.iconState = this.iconLiving;
          return;
        }
        if (world.time < this.perchUntil) return;
        this.perchUntil = world.time + 25 * 20;
        // Channel prefixes: keep the ones we can use, sometimes add one
        this.speak = this.speak.map((p) => {
          const bare = /^[:.#]\w\s*/.test(p) ? p.replace(/^[:.#]\w\s*/, "") : p;
          return this.availableChannels.length && this.ears && prob(50) ? `${pick(this.availableChannels)} ${bare}` : bare;
        });
        const item = this.searchForItem();
        if (item) {
          this.interest = item;
          this.emoteMe(`looks in ${item.name}'s direction and takes flight.`);
          this.state = State.Steal;
          this.iconState = this.iconLiving;
        }
        return;
      }
      case State.Wander: {
        this.interest = null;
        if (prob(90)) return void this.step(pick(CARDINALS));
        if (!this.heldItem && !this.perch) {
          const a = this.searchForPerchAndItem();
          if (!a) return;
          if (a instanceof Item || a instanceof Living) {
            this.interest = a;
            this.emoteMe(`turns and flies towards ${a.name}.`);
            this.state = State.Steal;
          } else {
            this.perch = a;
            this.state = State.Return;
          }
          return;
        }
        if (this.interest && this.inView(this.interest)) this.state = State.Steal;
        else if (this.perch && this.inView(this.perch)) this.state = State.Return;
        else {
          this.perch = this.searchForPerch();
          if (this.perch) this.state = State.Return;
        }
        return;
      }
      case State.Steal: {
        const t = this.interest;
        if (!t || this.heldItem || !this.inView(t)) return void (this.state = State.Return);
        if (this.adjacent(t)) {
          if (t instanceof Living) this.stealFromMob();
          else if (t instanceof Item && (!this.perch || t.getTurf() !== this.perch.getTurf())) {
            this.heldItem = t;
            t.forceMove(this);
            this.visibleMessage(`${e(this.name)} grabs ${e(t.name)}!`, `<span class='notice'>You grab ${e(t.name)}!</span>`);
          }
          this.interest = null;
          this.state = State.Return;
          return;
        }
        this.stepTo(t);
        return;
      }
      case State.Return: {
        const p = this.perch;
        if (!p || p.destroyed || !p.loc?.isTurf()) {
          this.perch = null;
          this.state = State.Wander;
          return;
        }
        if (this.adjacent(p)) {
          this.forceMove(p.getTurf());
          this.dropHeldItem(true);
          this.state = State.Perch;
          this.perchUntil = world.time + 25 * 20;
          this.iconState = this.iconSit;
          return;
        }
        this.stepTo(p);
        return;
      }
      case State.Flee: {
        const t = this.interest;
        if (!(t instanceof Living)) return void (this.state = State.Wander);
        this.stepAway(t);
        if (Math.max(Math.abs(t.x - this.x), Math.abs(t.y - this.y)) > 7) this.state = State.Wander;
        return;
      }
      case State.Attack: {
        const t = this.interest;
        if (!(t instanceof Living) || t.destroyed) {
          this.interest = null;
          this.state = State.Wander;
          return;
        }
        if (!this.meleeDamageUpper) this.meleeDamageUpper = this.parrotDamageUpper;
        if (this.adjacent(t)) {
          if (t.stat !== Stat.Conscious) {
            this.interest = null;
            if (!this.heldItem) this.stealFromGround() || this.stealFromMob();
            this.state = this.perch && this.inView(this.perch) ? State.Return : State.Wander;
            return;
          }
          this.attacktext = pick(["claws at", "chomps"]);
          this.faceAtom(t);
          t.attackedUnarmed(this, Math.floor(Math.random() * (this.meleeDamageUpper - this.meleeDamageLower + 1)) + this.meleeDamageLower, this.attacktext, "sound/weapons/bite.ogg");
        } else this.stepTo(t);
        return;
      }
    }
  }
  emoteMe(text: string) {
    this.visibleMessage(`<span class='emote'><b>${e(this.name)}</b> ${e(text)}</span>`);
  }
  stepTo(a: Atom) {
    const dx = Math.sign(a.x - this.x), dy = Math.sign(a.y - this.y);
    const d = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0);
    if (d) this.step(d) || this.step(dx ? (dx > 0 ? 4 : 8) : dy > 0 ? 1 : 2);
    this.checkStuck();
  }
  stepAway(a: Atom) {
    const dx = Math.sign(this.x - a.x), dy = Math.sign(this.y - a.y);
    const d = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0);
    if (d) this.step(d) || this.step(pick(CARDINALS));
    this.checkStuck();
  }
  /** isStuck(): ten moves without getting anywhere and we give up */
  checkStuck() {
    const pos = `${this.x},${this.y}`;
    if (pos === this.lastPos) {
      if (++this.stuck >= 10) {
        this.stuck = 0;
        this.state = State.Wander;
      }
    } else this.stuck = 0;
    this.lastPos = pos;
  }
  visible() {
    return [...world.inRange(this, 7)].filter((a) => a !== this && !a.isTurf() && world.inView(this, a, 7));
  }
  notOnPerch(a: Atom) {
    return !(this.perch && a.getTurf() === this.perch.getTurf()) && a.loc !== this;
  }
  searchForItem(): Item | null {
    for (const a of this.visible()) {
      if (!this.notOnPerch(a)) continue;
      if (a instanceof Item && a.loc?.isTurf() && a.wClass < SMALL) return a;
      if (a instanceof Human) {
        const i = held(a).find((x) => x.wClass <= SMALL);
        if (i) return i;
      }
    }
    return null;
  }
  searchForPerch() {
    return this.visible().find((a) => DESIRED_PERCHES.some((p) => a.isType(p))) ?? null;
  }
  searchForPerchAndItem(): Atom | null {
    for (const a of this.visible()) {
      if (DESIRED_PERCHES.some((p) => a.isType(p))) return a;
      if (!this.notOnPerch(a)) continue;
      if (a instanceof Item && a.loc?.isTurf() && a.wClass <= SMALL) return a;
      if (a instanceof Human && held(a).some((x) => x.wClass <= SMALL)) return a;
    }
    return null;
  }
  stealFromGround(): Item | null {
    if (this.heldItem) return null;
    for (const a of world.inRange(this, 1)) {
      if (!(a instanceof Item) || a.loc === this || !a.loc?.isTurf() || a.wClass > SMALL) continue;
      if (!this.client && this.perch && a.getTurf() === this.perch.getTurf()) continue;
      this.heldItem = a;
      a.forceMove(this);
      this.visibleMessage(`${e(this.name)} grabs ${e(a.name)}!`, `<span class='notice'>You grab ${e(a.name)}!</span>`);
      return a;
    }
    return null;
  }
  stealFromMob(): Item | null {
    if (this.heldItem) return null;
    for (const m of world.mobsInView(this, 1)) {
      if (!(m instanceof Human) || !this.adjacent(m)) continue;
      const i = held(m).find((x) => x.wClass <= SMALL);
      if (!i) continue;
      m.unequip(i, true);
      i.forceMove(this);
      this.heldItem = i;
      this.visibleMessage(`${e(this.name)} grabs ${e(i.name)} out of ${e(m.name)}'s hand!`, `<span class='notice'>You snag ${e(i.name)} out of ${e(m.name)}'s hand!</span>`);
      return i;
    }
    return null;
  }
  /** Gently: crackers get eaten. Not gently: a grenade it was carrying goes off */
  dropHeldItem(gently: boolean) {
    const i = this.heldItem;
    if (!i) return;
    this.heldItem = null;
    if (i.isType("/obj/item/reagent_containers/food/snacks/cracker") && gently) {
      i.qdel();
      if (this.health < this.maxHealth) this.adjustBruteLoss(-10);
      this.emoteMe(`${this.name} eagerly downs the cracker.`);
      return;
    }
    i.forceMove(this.getTurf());
    if (!gently && i.isType("/obj/item/grenade")) (i as Item & { prime?(): void }).prime?.();
  }
  /** Hit it with something: it goes for you, or flees if it's hurt */
  provoked(by: Mob) {
    if (this.stat !== Stat.Conscious || this.client) return;
    this.interest = by;
    this.state = this.health > 30 ? State.Attack : State.Flee;
    this.iconState = this.iconLiving;
    this.dropHeldItem(false);
  }
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    if (user.intent === "harm" || user.intent === "disarm") this.provoked(user);
    return r;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/reagent_containers/food/snacks/cracker")) {
      // Poly wants a cracker
      item.qdel();
      if (this.health < this.maxHealth) this.adjustBruteLoss(-10);
      this.speakChance *= 1.27;
      this.speechShuffleRate += 10;
      user.toChat(`<span class='notice'>${e(this.name)} eagerly devours the cracker.</span>`);
      return true;
    }
    const r = super.attackBy(item, user);
    if (item.force && !item.isType("/obj/item/stack/medical")) this.provoked(user);
    return r;
  }
  override bulletAct(p: Movable) {
    const r = super.bulletAct(p);
    if (this.stat === Stat.Conscious && !this.client) {
      this.interest = null;
      this.state = State.Wander;
      this.iconState = this.iconLiving;
      this.dropHeldItem(false);
    }
    return r;
  }
}

/** Poly: the engineers' parrot, with a memory that outlives the shift */
/** SSpersistence.LoadPoly(): the first living Poly's phrases go to polytalk.json */
export function loadPoly(): void {
  for (const P of world.mobs) {
    if (!(P instanceof Poly) || P.stat === Stat.Dead) continue;
    twitterize(P.speechBuffer, SAVES, "polytalk");
    // Who's been duping the bird?!
    break;
  }
}

export class Poly extends Parrot {
  override type = "/mob/living/simple_animal/parrot/Poly";
  memorySaved = false;
  roundsSurvived = 0;
  longestSurvival = 0;
  longestDeathstreak = 0;
  override initialize() {
    this.ears = world.spawn<Radio>("/obj/item/radio/headset/headset_eng", null);
    super.initialize();
    this.ears.forceMove(this);
    this.availableChannels = [":e"];
    if (!this.isType("/mob/living/simple_animal/parrot/Poly/ghost")) this.readMemory();
    else this.memorySaved = true;
    if (this.isType("/mob/living/simple_animal/parrot/Poly/ghost")) return;
    if (this.roundsSurvived === this.longestSurvival && this.longestSurvival) {
      this.speak.push(pick([`...${this.longestSurvival}.`, "The things I've seen!", "I have lived many lives!", "What are you before me?"]));
      this.desc += ` Old as sin, and just as loud. Claimed to be ${this.roundsSurvived}.`;
      this.speakChance = 20;
      this.color = "#EEEE22";
    } else if (this.roundsSurvived === this.longestDeathstreak && this.longestDeathstreak) {
      this.speak.push(pick(["What are you waiting for!", "Violence breeds violence!", "Blood! Blood!", "Strike me down if you dare!"]));
      this.desc += ` The squawks of ${-this.roundsSurvived} dead parrots ring out in your ears...`;
      this.color = "#BB7777";
    } else if (this.roundsSurvived > 0) {
      this.speak.push(pick(["...again?", "No, It was over!", "Let me out!", "It never ends!"]));
      this.desc += ` Over ${this.roundsSurvived} shifts without a "terrible" "accident"!`;
    } else this.speak.push(pick(["...alive?", "This isn't parrot heaven!", "I live, I die, I live again!", "The void fades!"]));
  }
  readMemory() {
    let json: Record<string, any> | null = null;
    try {
      json = readJson(path.join(SAVES, "Poly.json")) as Record<string, any>;
    } catch {
      return;
    }
    this.speechBuffer = Array.isArray(json?.phrases) ? json!.phrases : [];
    this.roundsSurvived = Number(json?.roundssurvived) || 0;
    this.longestSurvival = Number(json?.longestsurvival) || 0;
    this.longestDeathstreak = Number(json?.longestdeathstreak) || 0;
  }
  writeMemory(dead: boolean) {
    const data: Record<string, unknown> = { phrases: this.speechBuffer };
    if (dead) {
      data.roundssurvived = Math.min(this.roundsSurvived - 1, 0);
      data.longestsurvival = this.longestSurvival;
      data.longestdeathstreak = Math.min(this.roundsSurvived - 1, this.longestDeathstreak);
    } else {
      data.roundssurvived = this.roundsSurvived + 1;
      data.longestsurvival = Math.max(this.roundsSurvived + 1, this.longestSurvival);
      data.longestdeathstreak = this.longestDeathstreak;
    }
    try {
      fs.mkdirSync(SAVES, { recursive: true });
      fs.writeFileSync(path.join(SAVES, "Poly.json"), JSON.stringify(data));
    } catch {
      /* the data folder isn't writable; Poly forgets */
    }
  }
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    if (!this.memorySaved) {
      this.writeMemory(true);
      this.memorySaved = true;
    }
    // The ghost of Poly: a record holder, or a 0.666% chance
    if (!this.isType("/mob/living/simple_animal/parrot/Poly/ghost") && (this.roundsSurvived === this.longestSurvival || this.roundsSurvived === this.longestDeathstreak || prob(0.666))) {
      const ghost = world.spawn<Mob>("/mob/living/simple_animal/parrot/Poly/ghost", this.getTurf());
      const player = [...world.players].find((p) => p.mob === (this as Mob));
      player?.setMob(ghost);
    }
    super.death(gibbed);
  }
}
world.events.on("roundEnd", () => {
  for (const m of world.mobs) if (m instanceof Poly && m.stat !== Stat.Dead && !m.memorySaved) {
    m.writeMemory(false);
    m.memorySaved = true;
  }
});

registerType("/mob/living/simple_animal/parrot", Parrot);
registerType("/mob/living/simple_animal/parrot/Poly", Poly);

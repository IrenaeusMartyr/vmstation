// The actual bots. Ported (simplified where noted) from secbot.dm, medbot.dm, cleanbot.dm, floorbot.dm,
// firebot.dm and honkbot.dm. Officer beep o'sky reporting for duty
import { world } from "../../../engine/world";
import { escapeHtml } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { typeExists } from "../../../engine/typetree";
import { Bot, BotMode } from "./bot";
import { Living } from "../living";
import { Carbon, Human } from "../human";
import { Floor, Plating, Space } from "../../turfs/turfs";
import { datacore } from "../../machinery/consoles";
import { ACCESS } from "../../access";
import { log, LogCategory } from "../../../log";
import { pick, prob } from "../../util";
import { Stat } from "../../../engine/mob";
import { Trait } from "../../../engine/traits";

const NEEDS_PERMIT = 1 << 3;
const cheb = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

// ---- securitron / beepsky ----
export class Secbot extends Bot {
  /** What it shouts when it spots a criminal */
  alertSounds() {
    return ["sound/voice/beepsky/criminal.ogg", "sound/voice/beepsky/justice.ogg", "sound/voice/beepsky/freeze.ogg"];
  }
  override type = "/mob/living/simple_animal/bot/secbot";
  override accessJob = "Detective";
  override radioChannel = "Security";
  target: Carbon | null = null;
  oldTarget = "";
  lastFound = 0;
  idcheck = false;
  weaponscheck = false;
  checkRecords = true;
  /** true = detain only (stun, no cuffs) */
  arrestType = false;
  private lastStun = 0;
  baseState(): string {
    return this.isType("/mob/living/simple_animal/bot/secbot/grievous") ? "grievous" : "secbot";
  }
  override unlockAccess() {
    return [ACCESS.security];
  }
  override updateIconState() {
    this.iconState = this.mode === BotMode.Hunt ? `${this.baseState()}-c` : `${this.baseState()}${this.on ? 1 : 0}`;
  }
  /** Original human/assess_threat */
  threat(c: Carbon): number {
    if (this.botEmagged) return 10;
    if (!(c instanceof Human)) return 0;
    let n = 0;
    const id = c.getIdCard();
    if (this.idcheck && !id && c.visibleName() === "Unknown") n += 4;
    if (this.weaponscheck && !(id?.access.includes(ACCESS.weapons))) {
      for (const it of c.held) if (it && it.itemFlags & NEEDS_PERMIT) n += 4;
      for (const it of [c.slots.belt, c.slots.back]) if (it && it.itemFlags & NEEDS_PERMIT) n += 2;
    }
    if (this.checkRecords) {
      const r = datacore.find((x) => x.name === c.visibleName());
      if (r?.criminal === "*Arrest*") n += 5;
      else if (r?.criminal === "Incarcerated" || r?.criminal === "Paroled") n += 2;
    }
    if (c.slots.head?.isType("/obj/item/clothing/head/wizard")) n += 2;
    if (c.speciesId !== "human") n += 1;
    return n;
  }
  lookForPerp() {
    for (const m of world.mobsInView(this, 7)) {
      if (!(m instanceof Carbon) || m.stat || m.handcuffed) continue;
      if (m.name === this.oldTarget && Date.now() < this.lastFound + 10_000) continue;
      const level = this.threat(m);
      if (level >= 4) {
        this.target = m;
        this.oldTarget = m.name;
        this.announce(`Level ${level} infraction alert!`);
        this.playSound(pick(this.alertSounds()), 50, false);
        this.visibleMessage(`<b>${escapeHtml(this.name)}</b> points at ${escapeHtml(m.name)}!`);
        this.mode = BotMode.Hunt;
        this.path = [];
        this.updateIcon();
        return true;
      }
    }
    return false;
  }
  stunAttack(c: Carbon) {
    this.playSound("sound/weapons/egloves.ogg", 50, true);
    c.paralyze(100);
    c.stuttering = 5;
    this.lastStun = Date.now();
    c.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} has stunned ${escapeHtml(c.name)}!</span>`, `<span class='userdanger'>${escapeHtml(this.name)} has stunned you!</span>`, undefined, c);
    log(LogCategory.Attack, `${this.name} stunned ${c.ckey ?? c.name}`);
  }
  cuff(c: Carbon) {
    this.mode = BotMode.Arrest;
    this.playSound("sound/weapons/cablecuff.ogg", 30, true);
    c.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} is trying to put zipties on ${escapeHtml(c.name)}!</span>`, `<span class='userdanger'>${escapeHtml(this.name)} is trying to put zipties on you!</span>`, undefined, c);
    this.addTimer(() => {
      if (!world.adjacent(this, c) || c.handcuffed || !(c instanceof Human)) return;
      const ties = typeExists("/obj/item/restraints/handcuffs/cable/zipties/used") ? "/obj/item/restraints/handcuffs/cable/zipties/used" : "/obj/item/restraints/handcuffs";
      c.equipToSlot(world.spawn(ties, c.getTurf()) as Item, "handcuffed", true);
      c.dropAllHeld?.();
      this.playSound(pick(["sound/voice/beepsky/god.ogg", "sound/voice/beepsky/iamthelaw.ogg", "sound/voice/beepsky/secureday.ogg", "sound/voice/beepsky/radio.ogg", "sound/voice/beepsky/insult.ogg", "sound/voice/beepsky/creep.ogg"]), 50, false);
      log(LogCategory.Attack, `${this.name} cuffed ${c.ckey ?? c.name}`);
      this.backToIdle();
    }, 60);
  }
  backToIdle() {
    this.target = null;
    this.lastFound = Date.now();
    this.frustration = 0;
    this.anchored = false;
    this.mode = BotMode.Idle;
    this.path = [];
    this.updateIcon();
  }
  botAction() {
    switch (this.mode) {
      case BotMode.Idle:
        if (!this.lookForPerp() && this.autoPatrol) this.mode = BotMode.StartPatrol;
        return;
      case BotMode.Hunt: {
        const t = this.target;
        if (!t || t.destroyed || this.frustration >= 8) return this.backToIdle();
        if (world.adjacent(this, t) && t.loc?.isTurf()) {
          this.stunAttack(t);
          this.mode = BotMode.PrepArrest;
          this.anchored = true;
          return;
        }
        const before = cheb(this, t);
        this.moveTo(t, 1);
        this.frustration = cheb(this, t) >= before ? this.frustration + 1 : 0;
        return;
      }
      case BotMode.PrepArrest: {
        const t = this.target;
        if (!t || !world.adjacent(this, t) || !t.loc?.isTurf() || (Date.now() - this.lastStun > 8000 && !t.lying)) {
          this.anchored = false;
          this.frustration = 0;
          this.mode = BotMode.Hunt;
          return;
        }
        if (!this.arrestType && !t.handcuffed && t instanceof Human) this.cuff(t);
        else this.backToIdle();
        return;
      }
      case BotMode.Arrest:
        return; // Waiting on the zipties
      case BotMode.StartPatrol:
      case BotMode.Patrol:
        if (this.lookForPerp()) return;
        this.patrolStep();
    }
  }
  override attackedBy(item: Item, user: Mob) {
    super.attackedBy(item, user);
    // You hit beepsky. Beepsky remembers
    if (item.force > 0 && user instanceof Carbon && !this.target && this.on) {
      this.target = user;
      this.mode = BotMode.Hunt;
    }
  }
  override settings(): [string, string, boolean | string][] {
    return [["idcheck", "Arrest Unidentifiable Persons", this.idcheck], ["weaponscheck", "Arrest for Unauthorized Weapons", this.weaponscheck], ["records", "Arrest for Warrant", this.checkRecords], ["arrest", "Operating Mode", this.arrestType ? "Detain" : "Arrest"]];
  }
  override toggle(id: string) {
    if (id === "idcheck") this.idcheck = !this.idcheck;
    else if (id === "weaponscheck") this.weaponscheck = !this.weaponscheck;
    else if (id === "records") this.checkRecords = !this.checkRecords;
    else if (id === "arrest") this.arrestType = !this.arrestType;
    else return false;
    return true;
  }
  override emagNoun() {
    return "target assessment circuits";
  }
  override dropParts() {
    const t = this.getTurf();
    for (const p of ["/obj/item/assembly/signaler", "/obj/item/clothing/head/helmet", "/obj/item/melee/baton"]) if (t && typeExists(p)) world.spawn(p, t);
  }
}

// ---- medibot ----
export class Medbot extends Bot {
  override type = "/mob/living/simple_animal/bot/medbot";
  override accessJob = "Medical Doctor";
  override radioChannel = "Medical";
  patient: Carbon | null = null;
  lastNewPatientSpeak = 0;
  injectionAmount = 15;
  healThreshold = 10;
  declareCrit = true;
  declareCooldown = 0;
  stationaryMode = false;
  skin: string | null = null;
  private injecting = false;
  baseState() {
    return "medibot";
  }
  override unlockAccess() {
    return [ACCESS.medical];
  }
  override buildOverlays() {
    return this.skin ? [{ icon: this.icon, state: `medskin_${this.skin}` }] : [];
  }
  /** What would we inject (original medicate_patient picks the worst damage) */
  treatment(c: Carbon): string | null {
    if (c.stat === Stat.Dead || c.isType("/mob/living/carbon/monkey") && false) return null;
    if (this.botEmagged) return "/datum/reagent/toxin/chloralhydrate";
    const has = (p: string) => c.reagents.has(p);
    if (c.getBruteLoss() >= this.healThreshold && !has("/datum/reagent/medicine/bicaridine")) return "/datum/reagent/medicine/bicaridine";
    if (c.oxyLoss >= 15 && !has("/datum/reagent/medicine/dexalin")) return "/datum/reagent/medicine/dexalin";
    if (c.getFireLoss() >= this.healThreshold && !has("/datum/reagent/medicine/kelotane")) return "/datum/reagent/medicine/kelotane";
    if (c.toxLoss >= this.healThreshold && !has("/datum/reagent/medicine/charcoal")) return "/datum/reagent/medicine/charcoal";
    return null;
  }
  findPatient() {
    for (const m of world.mobsInView(this, 7)) {
      if (!(m instanceof Carbon) || m.stat === Stat.Dead || this.ignore.has(m.id) || !this.treatment(m)) continue;
      this.patient = m;
      if (Date.now() > this.lastNewPatientSpeak + 30_000) {
        this.voiced({ [`Hey, ${m.name}! Hold on, I'm coming.`]: "coming", [`Wait ${m.name}! I want to help!`]: "help", [`${m.name}, you appear to be injured!`]: "injured" });
        this.lastNewPatientSpeak = Date.now();
      }
      this.mode = BotMode.Healing;
      return true;
    }
    return false;
  }
  /** speak() a line and play its recording (the messagevoice lists) */
  voiced(lines: Record<string, string>) {
    const msg = pick(Object.keys(lines));
    this.announce(msg);
    this.playSound(`sound/voice/medbot/${lines[msg]}.ogg`, 50);
  }
  botAction() {
    if (this.injecting) return;
    // Idle chatter
    if (!this.patient && Math.random() < 0.01) {
      this.voiced({ "Radar, put a mask on!": "radar", "There's always a catch, and I'm the best there is.": "catch", "I knew it, I should've been a plastic surgeon.": "surgeon", "What kind of medbay is this? Everyone's dropping like flies.": "flies", "Delicious!": "delicious" });
    }
    if (this.mode === BotMode.Healing || this.patient) {
      const p = this.patient;
      // Lost them
      if (p && !p.destroyed && p.stat === Stat.Dead) this.voiced({ "No! Stay with me!": "no", "Live, damnit! LIVE!": "live", "I...I've never lost a patient before. Not today, I mean.": "lost" });
      if (!p || p.destroyed || p.stat === Stat.Dead || !this.treatment(p) || this.frustration > 8) {
        if (p && this.frustration > 8) this.ignore.add(p.id);
        this.patient = null;
        this.mode = BotMode.Idle;
        this.frustration = 0;
        return;
      }
      if (world.adjacent(this, p)) return void this.medicate(p);
      if (this.stationaryMode) return;
      const before = cheb(this, p);
      this.moveTo(p, 1);
      this.frustration = cheb(this, p) >= before ? this.frustration + 1 : 0;
      return;
    }
    // crit patients get called in on the medical channel
    if (this.declareCrit && Date.now() > this.declareCooldown) {
      const crit = world.mobsInView(this, 7).find((m) => m instanceof Carbon && m.stat !== Stat.Dead && m.health <= 0);
      if (crit) {
        this.announce(`Medical emergency! ${crit.name} is in critical condition at ${this.getTurf()?.area?.name ?? "unknown location"}!`, "Medical");
        this.declareCooldown = Date.now() + 20_000;
      }
    }
    if (this.findPatient()) return;
    if (this.autoPatrol && !this.stationaryMode) this.patrolStep();
  }
  medicate(p: Carbon) {
    const chem = this.treatment(p);
    if (!chem) return;
    this.injecting = true;
    this.iconState = "medibots";
    p.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} is trying to inject ${escapeHtml(p.name)}!</span>`, `<span class='userdanger'>${escapeHtml(this.name)} is trying to inject you!</span>`, undefined, p);
    this.addTimer(() => {
      this.injecting = false;
      this.updateIcon();
      if (!world.adjacent(this, p)) return;
      p.reagents.add(chem, this.injectionAmount);
      p.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} injects ${escapeHtml(p.name)} with its syringe!</span>`, `<span class='userdanger'>${escapeHtml(this.name)} injects you with its syringe!</span>`, undefined, p);
      log(LogCategory.Attack, `${this.name} injected ${p.ckey ?? p.name} with ${chem}${this.botEmagged ? " (emagged)" : ""}`);
      if (!this.treatment(p)) {
        this.voiced({ "All patched up!": "patchedup", "An apple a day keeps me away.": "apple", "Feel better soon!": "feelbetter" });
        this.patient = null;
        this.mode = BotMode.Idle;
      }
    }, 30);
  }
  override settings(): [string, string, boolean | string][] {
    return [["threshold", "Healing Threshold", String(this.healThreshold)], ["crit", "Critical Patient Alerts", this.declareCrit], ["stationary", "Stationary Mode", this.stationaryMode]];
  }
  override toggle(id: string) {
    if (id === "threshold") this.healThreshold = this.healThreshold >= 75 ? 5 : this.healThreshold + 5;
    else if (id === "crit") this.declareCrit = !this.declareCrit;
    else if (id === "stationary") this.stationaryMode = !this.stationaryMode;
    else return false;
    return true;
  }
  override emagNoun() {
    return "reagent synthesis circuits";
  }
  override dropParts() {
    const t = this.getTurf();
    for (const p of ["/obj/item/storage/firstaid", "/obj/item/healthanalyzer"]) if (t && typeExists(p)) world.spawn(p, t);
    if (this.botEmagged && Math.random() < 0.25) this.playSound("sound/voice/medbot/insult.ogg", 50);
  }
}

// ---- cleanbot ----
export class Cleanbot extends Bot {
  override type = "/mob/living/simple_animal/bot/cleanbot";
  override accessJob = "Janitor";
  override radioChannel = "Service";
  target: Atom | null = null;
  blood = true;
  trash = false;
  private busy = false;
  baseState() {
    return "cleanbot";
  }
  override unlockAccess() {
    return [ACCESS.janitor];
  }
  wants(a: Atom) {
    if (this.ignore.has(a.id)) return false;
    if (a.isType("/obj/effect/decal/cleanable")) return this.blood || !(a.isType("/obj/effect/decal/cleanable/blood") || a.isType("/obj/effect/decal/cleanable/trail_holder"));
    return this.trash && a.isType("/obj/item/trash");
  }
  botAction() {
    if (this.busy) return;
    if (this.botEmagged && prob(5)) {
      // Original: emagged cleanbots spray acid... or at least make a mess
      const t = this.getTurf();
      if (t && typeExists("/obj/effect/decal/cleanable/oil")) world.spawn("/obj/effect/decal/cleanable/oil", t);
    }
    if (!this.target || this.target.destroyed) {
      this.target = null;
      for (const t of world.turfsInRange(this, 7)) {
        const hit = t.contents.find((c) => this.wants(c));
        if (hit && world.lineOfSight(this.getTurf()!, t)) {
          this.target = hit;
          this.mode = BotMode.MoveToWork;
          break;
        }
      }
    }
    const tg = this.target;
    if (!tg) {
      if (this.autoPatrol) this.patrolStep();
      return;
    }
    if (this.getTurf() === tg.getTurf()) {
      this.busy = true;
      this.mode = BotMode.Cleaning;
      this.iconState = "cleanbot-c";
      this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} begins to clean up ${escapeHtml(tg.name)}.</span>`);
      this.addTimer(() => {
        this.busy = false;
        this.updateIcon();
        if (!tg.destroyed && tg.getTurf() === this.getTurf()) tg.qdel();
        this.target = null;
        this.mode = BotMode.Idle;
      }, 10);
      return;
    }
    const before = cheb(this, tg);
    this.moveTo(tg);
    if (cheb(this, tg) >= before && ++this.frustration > 6) {
      this.ignore.add(tg.id);
      this.target = null;
      this.frustration = 0;
    }
  }
  override settings(): [string, string, boolean | string][] {
    return [["blood", "Clean Blood", this.blood], ["trash", "Collect Trash", this.trash]];
  }
  override toggle(id: string) {
    if (id === "blood") this.blood = !this.blood;
    else if (id === "trash") this.trash = !this.trash;
    else return false;
    return true;
  }
  override dropParts() {
    const t = this.getTurf();
    for (const p of ["/obj/item/reagent_containers/glass/bucket", "/obj/item/assembly/prox_sensor"]) if (t && typeExists(p)) world.spawn(p, t);
  }
}

// ---- floorbot ----
export class Floorbot extends Bot {
  override type = "/mob/living/simple_animal/bot/floorbot";
  override accessJob = "Station Engineer";
  override radioChannel = "Engineering";
  tiles = 0;
  maxTiles = 100;
  autoTile = false; // Places tiles over bare plating
  fixFloors = true;
  replaceSpace = true; // Original "place_floor"/"replace tiles in space"
  target: import("../../../engine/turf").Turf | null = null;
  private busy = false;
  baseState() {
    return "floorbot";
  }
  override unlockAccess() {
    return [ACCESS.construction];
  }
  override updateIconState() {
    this.iconState = `floorbot${this.on ? 1 : 0}${this.tiles ? "" : "e"}`;
  }
  needsWork(t: import("../../../engine/turf").Turf) {
    if (this.ignore.has(t.id)) return false;
    if (t instanceof Space) return this.replaceSpace && this.tiles > 0 && world.neighbours(t).some((n) => !(n instanceof Space)) && t.area?.type.startsWith("/area/space") === false;
    if (t instanceof Floor && (t.broken || t.burnt)) return this.fixFloors;
    if (t instanceof Plating && this.autoTile && this.tiles > 0) return true;
    return false;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stack/tile/plasteel")) {
      const st = item as Item & { amount: number; use(n: number): boolean };
      const n = Math.min(st.amount, this.maxTiles - this.tiles);
      if (n <= 0) return user.toChat("<span class='warning'>The floorbot can't hold any more tiles!</span>"), true;
      st.use(n);
      this.tiles += n;
      user.toChat(`<span class='notice'>You load ${n} tiles into the floorbot. It now contains ${this.tiles} tiles.</span>`);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  botAction() {
    if (this.busy) return;
    if (!this.target || !this.needsWork(this.target)) {
      this.target = null;
      // pick up loose tiles first, like the original
      for (const t of world.turfsInRange(this, 7)) {
        if (this.needsWork(t)) {
          this.target = t;
          this.mode = BotMode.MoveToWork;
          break;
        }
      }
    }
    const tg = this.target;
    if (!tg) {
      if (this.autoPatrol) this.patrolStep();
      return;
    }
    const here = this.getTurf();
    if (here === tg || (tg instanceof Space && here && world.adjacent(this, tg))) {
      this.busy = true;
      this.mode = BotMode.Repairing;
      this.addTimer(() => {
        this.busy = false;
        this.mode = BotMode.Idle;
        this.target = null;
        if (tg.destroyed) return;
        if (tg instanceof Space && this.tiles > 0) {
          tg.changeTurf("/turf/open/floor/plating");
          this.tiles--;
        } else if (tg instanceof Floor && (tg.broken || tg.burnt)) {
          tg.changeTurf("/turf/open/floor/plasteel");
        } else if (tg instanceof Plating && this.tiles > 0) {
          tg.changeTurf("/turf/open/floor/plasteel");
          this.tiles--;
        }
        this.updateIcon();
      }, 20);
      return;
    }
    const before = cheb(this, tg);
    this.moveTo(tg, tg instanceof Space ? 1 : 0);
    if (cheb(this, tg) >= before && ++this.frustration > 6) {
      this.ignore.add(tg.id);
      this.target = null;
      this.frustration = 0;
    }
  }
  override settings(): [string, string, boolean | string][] {
    return [["tiles", "Tiles left", String(this.tiles)], ["autotile", "Place floor tiles", this.autoTile], ["fix", "Fix damaged floors", this.fixFloors], ["space", "Replace space", this.replaceSpace]];
  }
  override toggle(id: string) {
    if (id === "autotile") this.autoTile = !this.autoTile;
    else if (id === "fix") this.fixFloors = !this.fixFloors;
    else if (id === "space") this.replaceSpace = !this.replaceSpace;
    else return false;
    return true;
  }
  override dropParts() {
    const t = this.getTurf();
    if (t && this.tiles && typeExists("/obj/item/stack/tile/plasteel")) world.spawn("/obj/item/stack/tile/plasteel", t, { amount: this.tiles });
    for (const p of ["/obj/item/storage/toolbox/mechanical", "/obj/item/assembly/prox_sensor"]) if (t && typeExists(p)) world.spawn(p, t);
  }
}

// ---- firebot ----
export class Firebot extends Bot {
  override type = "/mob/living/simple_animal/bot/firebot";
  override accessJob = "Station Engineer";
  override radioChannel = "Engineering";
  target: Atom | null = null;
  extinguishPeople = true;
  extinguishFires = true;
  private lastSpray = 0;
  private speechCooldown = 0;
  private detectedCooldown = 0;
  private lastTarget: Atom | null = null;
  baseState() {
    return "firebot";
  }
  override unlockAccess() {
    return [ACCESS.construction];
  }
  botAction() {
    const burning = this.extinguishPeople ? world.mobsInView(this, 7).find((m) => m instanceof Living && (m.onFire || this.botEmagged) && m !== this) : undefined;
    const hot = this.extinguishFires ? [...world.turfsInRange(this, 6)].find((t) => t.contents.some((c) => c.isType("/obj/effect/hotspot"))) : undefined;
    this.target = burning ?? hot ?? null;
    // Idle chatter
    if (!this.target && Math.random() < 0.01) {
      const lines: Record<string, string> = { "No fires detected.": "nofires", "Only you can prevent station fires.": "onlyyou", "Temperature nominal.": "tempnominal", "Keep it cool.": "keepitcool" };
      const msg = pick(Object.keys(lines));
      this.announce(msg);
      this.playSound(`sound/voice/firebot/${lines[msg]}.ogg`, 50);
    }
    // scan(): a new fire
    if (this.target && this.target !== this.lastTarget && Date.now() > this.detectedCooldown) {
      this.announce("Fire detected!");
      this.playSound("sound/voice/firebot/detected.ogg", 50);
      this.detectedCooldown = Date.now() + 30_000;
    }
    this.lastTarget = this.target;
    if (!this.target) {
      if (this.autoPatrol) this.patrolStep();
      return;
    }
    if (cheb(this, this.target) <= 2) {
      if (Date.now() - this.lastSpray < 1500) return;
      this.lastSpray = Date.now();
      if (Date.now() > this.speechCooldown) {
        const person = this.target.isType("/mob/living/carbon/human");
        this.announce(person ? "Stop, drop and roll!" : "Extinguishing!");
        this.playSound(person ? "sound/voice/firebot/stopdropnroll.ogg" : "sound/voice/firebot/extinguishing.ogg", 50);
        this.speechCooldown = Date.now() + 30_000;
      }
      this.iconState = "firebot1_use";
      this.addTimer(() => this.updateIcon(), 10);
      this.playSound("sound/effects/extinguish.ogg", 75, true);
      for (const t of world.turfsInRange(this.target, 1)) {
        for (const c of [...t.contents]) {
          if (c.isType("/obj/effect/hotspot")) c.qdel();
          if (c instanceof Living) {
            c.extinguish();
            if (this.botEmagged) c.knockdown(20);
          }
        }
        if (typeExists("/obj/effect/particle_effect/water")) {
          const w = world.spawn("/obj/effect/particle_effect/water", t);
          this.addTimer(() => w.destroyed || w.qdel(), 10);
        }
      }
      return;
    }
    this.moveTo(this.target, 2);
  }
  override settings(): [string, string, boolean | string][] {
    return [["people", "Extinguish People", this.extinguishPeople], ["fires", "Extinguish Fires", this.extinguishFires]];
  }
  override toggle(id: string) {
    if (id === "people") this.extinguishPeople = !this.extinguishPeople;
    else if (id === "fires") this.extinguishFires = !this.extinguishFires;
    else return false;
    return true;
  }
  override dropParts() {
    const t = this.getTurf();
    for (const p of ["/obj/item/extinguisher", "/obj/item/assembly/prox_sensor"]) if (t && typeExists(p)) world.spawn(p, t);
  }
}

// ---- honkbot ----
export class Honkbot extends Bot {
  override type = "/mob/living/simple_animal/bot/honkbot";
  override accessJob = "Clown";
  override radioChannel = "Service";
  private nextHonk = 0;
  baseState() {
    return "honkbot";
  }
  override updateIconState() {
    this.iconState = "honkbot";
  }
  override emagAct(user: Mob | null) {
    const was = this.botEmagged;
    const r = super.emagAct(user);
    if (!was && this.botEmagged) {
      user?.toChat(`<span class='danger'>You short out ${escapeHtml(this.name)}'s sound control system. It gives out an evil laugh!!</span>`);
      this.audibleMessage(`<span class='danger'>${escapeHtml(this.name)} gives out an evil laugh!</span>`);
      this.playSound("sound/machines/honkbot_evil_laugh.ogg", 75, true);
    }
    return r;
  }
  botAction() {
    // Finds someone, honks at them, sometimes slips them with a banana peel's worth of comedy
    if (Date.now() < this.nextHonk) {
      if (prob(20)) this.step(pick([1, 2, 4, 8]));
      return;
    }
    const victim = world.mobsInView(this, 5).find((m) => m instanceof Carbon && m.stat === Stat.Conscious && (this.botEmagged || !m.hasTrait(Trait.Clumsy)));
    if (!victim) {
      if (this.autoPatrol) this.patrolStep();
      else if (prob(30)) this.step(pick([1, 2, 4, 8]));
      return;
    }
    if (!world.adjacent(this, victim)) return void this.moveTo(victim, 1);
    this.nextHonk = Date.now() + 12_000;
    this.playSound(this.botEmagged ? "sound/items/airhorn.ogg" : "sound/items/bikehorn.ogg", 50, true);
    victim.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} honks at ${escapeHtml(victim.name)}!</span>`);
    if (this.botEmagged && victim instanceof Living) {
      victim.knockdown(40);
      victim.earDeaf = Math.max(victim.earDeaf, 5);
    }
  }
}

registerType("/mob/living/simple_animal/bot/secbot", Secbot);
registerType("/mob/living/simple_animal/bot/medbot", Medbot);
registerType("/mob/living/simple_animal/bot/cleanbot", Cleanbot);
registerType("/mob/living/simple_animal/bot/floorbot", Floorbot);
registerType("/mob/living/simple_animal/bot/firebot", Firebot);
registerType("/mob/living/simple_animal/bot/honkbot", Honkbot);
void Plating;

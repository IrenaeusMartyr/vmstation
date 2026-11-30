// the DNA modifier console. ported from machinery/computer/dna_console.dm (+ dna injectors and chromosomes).
// stick a monkey (or your coworker) in the scanner next to it. fix the X's in a gene sequence to switch the
// mutation on, store what you find, mix two into something new, print injectors. or pulse the unique identity
// to change how they look. radiation included free of charge
import { Stat } from "../../engine/mob";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Computer } from "../machinery/computer";
import { DnaScanner } from "../medical/medical";
import { Carbon, Human } from "../mobs/human";
import { openUI, type UIHost } from "../ui";
import { Trait } from "../../engine/traits";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { DEFS, genetics, getDNA, trueSequence, MutClass, newInst, DNA_BLOCK_SIZE, type MutationInst } from "./dna";

const NUMBER_OF_BUFFERS = 3;
const INJECTOR_TIMEOUT = 10_000;
const SCRAMBLE_TIMEOUT = 60_000;
const JOKER_TIMEOUT = 1_200_000;
const RAD_STRENGTH_MAX = 15, RAD_DURATION_MAX = 30;
/** Original GLOB.mutation_recipes (_combined.dm) */
const RECIPES: [string, string, string][] = [["strong", "radioactive", "hulk"], ["thermal", "radioactive", "thermal/x_ray"], ["antenna", "paranoia", "mindreader"], ["insulated", "radioactive", "shock"]];

interface Buffer { label: string; ui?: string; ue?: string; name?: string; bloodType?: string }

const gaussian = (sd: number) => {
  const u = 1 - Math.random(), v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * sd;
};
const wrap = (n: number, lo: number, hi: number) => ((((n - lo) % (hi - lo)) + (hi - lo)) % (hi - lo)) + lo;

export class DnaConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/scan_consolenew";
  radDuration = 2;
  radStrength = 1;
  buffers: (Buffer | null)[] = [null, null, null];
  stored: MutationInst[] = [];
  chromosomes: Item[] = [];
  maxStorage = 6;
  combine: string | null = null;
  injectorReady = 0;
  jokerReady = 0;
  scrambleReady = 0;
  disk: (Item & { fields?: Buffer | null; mutations?: MutationInst[] }) | null = null;
  lastChange = "";
  busyUntil = 0;
  uiKind = "dnaconsole";
  uiSize: [number, number] = [760, 600];

  scanner(): DnaScanner | null {
    for (const n of world.turfsInRange(this, 1)) for (const c of n.contents) if (c instanceof DnaScanner) return c;
    return null;
  }
  /** whoever is in the scanner, if we can work on them */
  subject(): Carbon | null {
    const o = this.scanner()?.occupant;
    if (!(o instanceof Carbon) || o.hasTrait(Trait.RadImmune) || o.stat === Stat.Dead) return null;
    return o;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/chromosome")) {
      if (this.chromosomes.length >= 6) return user.toChat("<span class='warning'>You cannot store any more chromosomes!</span>"), true;
      if (!user.transferItemTo(item, this)) return true;
      this.chromosomes.push(item);
      user.toChat(`<span class='notice'>You insert ${escapeHtml(item.name)}.</span>`);
      return true;
    }
    if (item.isType("/obj/item/dnainjector/activator")) {
      const a = item as Item & { filled?: boolean; research?: boolean };
      if (a.filled && a.research) {
        const c = generateChromosome();
        if (c) world.spawn(c, this.getTurf());
        user.toChat("<span class='notice'>Chromosome succesfully extracted.</span>");
      } else user.toChat("<span class='notice'>Recycled injector.</span>");
      item.qdel();
      return true;
    }
    if (item.isType("/obj/item/disk/data") && !this.disk) {
      if (!user.transferItemTo(item, this)) return true;
      this.disk = item as DnaConsole["disk"];
      user.toChat(`<span class='notice'>You insert ${escapeHtml(item.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }

  name_(id: string, active: boolean, scrambled: boolean) {
    if (active && !scrambled) genetics.discovered.add(id);
    return genetics.discovered.has(id) && !scrambled ? DEFS.get(id)?.name ?? id : genetics.aliases.get(id) ?? "Unknown";
  }
  uiData() {
    const occ = this.subject();
    const d = occ ? getDNA(occ) : null;
    const sc = this.scanner();
    const muts = d ? [...d.index].map(([id, seq]) => {
      const inst = d.get(id);
      const active = !!inst;
      const scr = !!inst?.scrambled || d.scrambled;
      const known = genetics.discovered.has(id);
      return { id, alias: genetics.aliases.get(id), name: this.name_(id, active, scr), desc: known && !scr ? DEFS.get(id)?.desc : "", active, seq: scr ? seq.replace(/./g, "?") : seq, quality: known ? DEFS.get(id)?.quality : 0, instability: DEFS.get(id)?.instability ?? 0 };
    }) : [];
    const extra = d ? d.mutations.filter((m) => m.cls === MutClass.Extra).map((m) => ({ id: m.id, name: DEFS.get(m.id)?.name ?? m.id, chromosome: m.chromosome })) : [];
    return {
      scanner: sc ? { open: sc.stateOpen, locked: !!sc.locked } : null,
      busy: Date.now() < this.busyUntil,
      occupant: occ ? { name: occ.name, health: Math.round(occ.health), radiation: Math.round(occ.radiation), stability: d!.stability, ui: d!.ui, ue: occ instanceof Human ? occ.dnaUE : "" } : null,
      radDuration: this.radDuration,
      radStrength: this.radStrength,
      mutations: muts,
      extra,
      stored: this.stored.map((m, i) => ({ i, id: m.id, name: DEFS.get(m.id)?.name ?? m.id, combine: this.combine === m.id })),
      chromosomes: this.chromosomes.map((c, i) => ({ i, name: c.name })),
      buffers: this.buffers.map((b, i) => (b ? { i, label: b.label, ui: !!b.ui, ue: !!b.ue } : { i, label: null })),
      disk: this.disk ? { name: this.disk.name, fields: this.disk.fields?.label ?? null } : null,
      injectorReady: Date.now() >= this.injectorReady,
      jokerReady: Date.now() >= this.jokerReady,
      scrambleReady: Date.now() >= this.scrambleReady,
      lastChange: this.lastChange,
      maxStorage: this.maxStorage,
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const occ = this.subject();
    const d = occ ? getDNA(occ) : null;
    const num = Math.round(Number(params.num));
    const id = String(params.id ?? "");
    switch (action) {
      case "toggleopen": {
        const sc = this.scanner();
        if (!sc) return false;
        if (sc.stateOpen) sc.closeWith(null);
        else if (!sc.locked) sc.open();
        return true;
      }
      case "togglelock": {
        const sc = this.scanner() as DnaScanner | null;
        if (sc) sc.locked = !sc.locked;
        return true;
      }
      case "setduration":
        this.radDuration = wrap(num || 1, 1, RAD_DURATION_MAX + 1);
        return true;
      case "setstrength":
        this.radStrength = wrap(num || 1, 1, RAD_STRENGTH_MAX + 1);
        return true;
      case "scramble":
        if (!occ || !d || Date.now() < this.scrambleReady) return false;
        d.removeAll([MutClass.Normal, MutClass.Extra]);
        d.generateBlocks();
        this.scrambleReady = Date.now() + SCRAMBLE_TIMEOUT;
        user.toChat("<span class='notice'>DNA scrambled.</span>");
        occ.radiation += 50;
        return true;
      case "pulsegene": {
        // set one letter of a gene to A/T/G/C/X (or the JOKER, which reads the right one off the true sequence)
        if (!occ || !d || !d.index.has(id) || num < 1) return false;
        let gene = String(params.gene).toUpperCase();
        let seq = d.index.get(id)!;
        if (num > seq.length) return false;
        if (gene === "JOKER") {
          if (Date.now() < this.jokerReady) return false;
          gene = trueSequence(id)[num - 1];
          this.jokerReady = Date.now() + JOKER_TIMEOUT;
        }
        if (!["A", "T", "G", "C", "X"].includes(gene)) return false;
        seq = seq.slice(0, num - 1) + gene + seq.slice(num);
        d.index.set(id, seq);
        occ.radiation += 1;
        d.check();
        return true;
      }
      case "nullify": {
        if (!d) return false;
        const m = d.get(id);
        if (m && (!d.inSequence(id) || m.scrambled)) d.remove(id);
        return true;
      }
      case "savemut": {
        if (!d) return false;
        const m = d.get(id);
        if (!m) return false;
        if (this.stored.length >= this.maxStorage) return void user.toChat("<span class='warning'>Mutation storage is full.</span>");
        this.stored.push({ ...m });
        user.toChat("<span class='notice'>Mutation succesfully stored.</span>");
        return true;
      }
      case "deletemut":
        this.stored.splice(num, 1);
        return true;
      case "combine": {
        const m = this.stored[num];
        if (!m) return false;
        if (this.stored.length >= this.maxStorage) return void user.toChat("<span class='warning'>Not enough space to store potential mutation.</span>");
        if (!this.combine) {
          this.combine = m.id;
          user.toChat(`<span class='notice'>Selected ${escapeHtml(DEFS.get(m.id)?.name ?? m.id)} for combining</span>`);
          return true;
        }
        const r = RECIPES.find(([a, b]) => (a === this.combine && b === m.id) || (b === this.combine && a === m.id));
        this.combine = null;
        if (!r) return void user.toChat("<span class='warning'>Failed. No mutation could be created.</span>");
        this.stored.push(newInst(r[2], MutClass.Extra));
        genetics.discovered.add(r[2]);
        user.toChat("<span class='boldnotice'>Succes! New mutation has been added to storage</span>");
        return true;
      }
      case "activator":
      case "mutator": {
        if (Date.now() < this.injectorReady) return false;
        const m = (d?.get(id) ?? this.stored.find((x) => x.id === id)) as MutationInst | undefined;
        if (!m) return false;
        const inj = world.spawn<Injector>("/obj/item/dnainjector/activator", this.getTurf());
        inj.mutations = [{ ...m }];
        inj.doitanyway = action === "mutator";
        inj.research = action === "activator";
        inj.name = `${DEFS.get(m.id)?.name ?? m.id} ${action === "activator" ? "activator" : "injector"}`;
        this.injectorReady = Date.now() + (action === "mutator" ? INJECTOR_TIMEOUT * 5 : INJECTOR_TIMEOUT);
        return true;
      }
      case "applychromosome": {
        if (!d) return false;
        const m = d.get(id);
        const c = this.chromosomes[num];
        if (!m || !c || !canApply(c, m)) return false;
        applyChromosome(c, m);
        this.chromosomes.splice(num, 1);
        c.qdel();
        d.updateInstability(false);
        user.toChat(`<span class='notice'>You apply ${escapeHtml(c.name)} to ${escapeHtml(DEFS.get(m.id)?.name ?? m.id)}.</span>`);
        return true;
      }
      case "ejectchromosome": {
        const c = this.chromosomes[num];
        if (!c) return false;
        this.chromosomes.splice(num, 1);
        c.forceMove(this.getTurf());
        return true;
      }
      // ---- unique identity ----
      case "pulseui": {
        if (!occ || !d || Date.now() < this.busyUntil) return false;
        const sc = this.scanner() as DnaScanner | null;
        const was = !!sc?.locked;
        if (sc) sc.locked = true;
        this.busyUntil = Date.now() + this.radDuration * 1000;
        this.addTimer(() => {
          if (sc) sc.locked = was;
          if (this.subject() !== occ) return;
          occ.radiation += this.radDuration * this.radStrength;
          const len = d.ui.length;
          // Original randomize_radiation_accuracy: longer pulses hit closer to where you aimed
          const pos = wrap(Math.round(gaussian(3 / this.radDuration) + wrap(num, 1, len + 1)), 1, len + 1);
          const hex = d.ui[pos - 1];
          let ran = gaussian(this.radStrength);
          ran = ran === 0 ? (Math.random() < 0.5 ? -1 : 1) : ran < 0 ? Math.floor(ran) : Math.ceil(ran);
          const nh = wrap(parseInt(hex, 16) + ran, 0, 16).toString(16);
          d.ui = d.ui.slice(0, pos - 1) + nh + d.ui.slice(pos);
          this.lastChange = `UI #${Math.floor((pos - 1) / DNA_BLOCK_SIZE) + 1}-${((pos - 1) % DNA_BLOCK_SIZE) + 1}; ${hex}->${nh}`;
          d.applyUI();
        }, this.radDuration * 10);
        return true;
      }
      // ---- buffers ----
      case "setbuffer":
        if (!occ || !d || num < 0 || num >= NUMBER_OF_BUFFERS) return false;
        this.buffers[num] = { label: `Buffer${num + 1}:${occ.realName || occ.name}`, ui: d.ui, ue: occ instanceof Human ? occ.dnaUE : "", name: occ.realName || occ.name, bloodType: occ instanceof Human ? occ.bloodType : "" };
        return true;
      case "clearbuffer":
        if (num >= 0 && num < NUMBER_OF_BUFFERS) this.buffers[num] = null;
        return true;
      case "setbufferlabel": {
        const b = this.buffers[num];
        const t = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
        if (b && t) b.label = t;
        return true;
      }
      case "transferbuffer": {
        const b = this.buffers[num];
        if (!b || !occ || !d) return false;
        occ.radiation += 100 + Math.floor(Math.random() * 150);
        applyBuffer(occ, b, String(params.what));
        return true;
      }
      case "injector": {
        const b = this.buffers[num];
        if (!b || Date.now() < this.injectorReady) return false;
        const what = String(params.what);
        const fields: Buffer = { label: b.label };
        if (what === "ui" || what === "mixed") fields.ui = b.ui;
        if (what === "ue" || what === "mixed") Object.assign(fields, { ue: b.ue, name: b.name, bloodType: b.bloodType });
        const inj = world.spawn<Injector>("/obj/item/dnainjector/timed", this.getTurf());
        inj.fields = fields;
        inj.name = `DNA injector (${b.label})`;
        this.injectorReady = Date.now() + INJECTOR_TIMEOUT;
        return true;
      }
      // ---- disk ----
      case "savedisk":
        if (this.disk && this.buffers[num]) {
          this.disk.fields = { ...this.buffers[num]! };
          this.disk.name = `data disk [${this.buffers[num]!.label}]`;
        }
        return true;
      case "loaddisk":
        if (this.disk?.fields && num >= 0 && num < NUMBER_OF_BUFFERS) this.buffers[num] = { ...this.disk.fields };
        return true;
      case "ejectdisk":
        if (this.disk) {
          this.disk.forceMove(this.getTurf());
          user.putInHands(this.disk);
          this.disk = null;
        }
        return true;
    }
    return false;
  }
}

function applyBuffer(c: Carbon, b: Buffer, what: string) {
  const d = getDNA(c);
  if ((what === "ui" || what === "mixed") && b.ui) {
    d.ui = b.ui;
    d.applyUI();
  }
  if ((what === "ue" || what === "mixed") && b.name && b.ue && c instanceof Human) {
    c.realName = c.name = b.name;
    c.dnaUE = b.ue;
    if (b.bloodType) c.bloodType = b.bloodType;
  }
}

// ---- injectors ----
export class Injector extends Item {
  override type = "/obj/item/dnainjector";
  used = false;
  /** prebuilt ones (hulkmut etc) list their mutations in the typetree */
  addMutations: unknown[] = [];
  removeMutations: unknown[] = [];
  mutations: MutationInst[] = [];
  fields: Buffer | null = null;
  doitanyway = false;
  research = false;
  filled = false;
  override initialize() {
    super.initialize();
    const ids = (l: unknown[]) => l.map((x) => String((x as { $type?: string })?.$type ?? x).replace("/datum/mutation/human/", ""));
    if (!this.mutations.length) this.mutations = ids(this.addMutations).map((id) => newInst(id, MutClass.Extra));
    (this as Injector & { removeIds?: string[] }).removeIds = ids(this.removeMutations);
  }
  inject(m: Carbon, user: Mob): boolean {
    if (m.hasTrait(Trait.RadImmune)) return false;
    const d = getDNA(m);
    m.radiation += 20 + Math.floor(Math.random() * 30);
    let msg = `${user.ckey} injected ${m.ckey ?? m.name} with ${this.name}`;
    const activator = this.isType("/obj/item/dnainjector/activator");
    for (const id of (this as Injector & { removeIds?: string[] }).removeIds ?? []) d.remove(id);
    for (const inst of this.mutations) {
      if (inst.id === "race") {
        messageAdmins(`${user.ckey} injected ${m.ckey ?? m.name} with ${this.name} (MONKEY)`);
        msg += " (MONKEY)";
      }
      if (d.inSequence(inst.id)) {
        // Original activate_mutation: fix their copy of the gene
        d.index.set(inst.id, trueSequence(inst.id));
        d.check();
        if (activator) {
          if (this.research && m.client) {
            this.filled = true;
            this.name = `filled ${this.name}`;
          } else this.name = `expended ${this.name}`;
        }
      } else if (!activator || this.doitanyway) {
        d.add(inst.id, MutClass.Extra, this.isType("/obj/item/dnainjector/timed") ? 6000 * (DEFS.get(inst.id)?.timeCoeff ?? 1) : 0, inst);
        if (activator) this.name = `expended ${this.name}`;
      } else msg += " (FAILED)";
    }
    if (this.fields) applyBuffer(m, this.fields, this.fields.ui && this.fields.ue ? "mixed" : this.fields.ui ? "ui" : "ue");
    log(LogCategory.Attack, msg);
    return true;
  }
  override async attack(target: Mob, user: Mob) {
    if (this.used) return user.toChat("<span class='warning'>This injector is used up!</span>"), true;
    if (!(target instanceof Carbon)) return super.attack(target, user);
    if (target !== user) {
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} is trying to inject ${escapeHtml(target.name)} with ${escapeHtml(this.name)}!</span>`);
      if (!(await user.doAfter(30, target)) || this.used) return true;
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} injects ${escapeHtml(target.name)} with ${escapeHtml(this.name)}!</span>`);
    } else user.toChat(`<span class='notice'>You inject yourself with ${escapeHtml(this.name)}.</span>`);
    if (!this.inject(target, user)) user.toChat(`<span class='notice'>It appears that ${escapeHtml(target.name)} does not have compatible DNA.</span>`);
    this.used = true;
    this.iconState = "dnainjector0";
    this.desc += " This one is used up.";
    return true;
  }
}

// ---- chromosomes ----
const CHROMO = {
  "/obj/item/chromosome/stabilizer": { stabilizer: 0.8, weight: 1 },
  "/obj/item/chromosome/synchronizer": { synchronizer: 0.5, weight: 5 },
  "/obj/item/chromosome/power": { power: 1.5, weight: 5 },
  "/obj/item/chromosome/energy": { energy: 0.5, weight: 5 },
  "/obj/item/chromosome/reinforcer": { reinforce: true, weight: 3 },
} as Record<string, { stabilizer?: number; synchronizer?: number; power?: number; energy?: number; reinforce?: boolean; weight: number }>;
function generateChromosome() {
  const ok = Object.entries(CHROMO).filter(([p]) => typeExists(p));
  let r = Math.random() * ok.reduce((a, [, c]) => a + c.weight, 0);
  for (const [p, c] of ok) if ((r -= c.weight) <= 0) return p;
  return ok[0]?.[0] ?? null;
}
function canApply(c: Item, m: MutationInst) {
  if (m.chromosome) return false;
  const spec = CHROMO[c.type];
  const def = DEFS.get(m.id);
  if (!spec || !def) return false;
  if (spec.reinforce) return !m.mutadoneProof;
  return (spec.stabilizer !== undefined && def.coeffs.stabilizer !== -1) || (spec.synchronizer !== undefined && def.coeffs.synchronizer !== -1)
    || (spec.power !== undefined && def.coeffs.power !== -1) || (spec.energy !== undefined && def.coeffs.energy !== -1);
}
function applyChromosome(c: Item, m: MutationInst) {
  const spec = CHROMO[c.type];
  const def = DEFS.get(m.id)!;
  if (spec.reinforce) m.mutadoneProof = true;
  if (spec.stabilizer !== undefined && def.coeffs.stabilizer !== -1) m.stabilizer = spec.stabilizer;
  if (spec.synchronizer !== undefined && def.coeffs.synchronizer !== -1) m.synchronizer = spec.synchronizer;
  if (spec.power !== undefined && def.coeffs.power !== -1) m.power = spec.power;
  if (spec.energy !== undefined && def.coeffs.energy !== -1) m.energy = spec.energy;
  m.chromosome = c.name;
}

registerType("/obj/machinery/computer/scan_consolenew", DnaConsole);
registerType("/obj/item/dnainjector", Injector);

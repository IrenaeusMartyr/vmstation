// plant genes + the DNA manipulator. ported (simplified) from modules/hydroponics/gene_modder.dm + plant_genes.dm.
// pull a trait or a stat off one seed onto a gene disk (that seed is toast), stick it into another seed.
// the traits that do something here: glow, densified chemicals, separated chemicals, perennial growth
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Seed } from "./botany";
import type { ReagentContainer } from "../reagents/containers";
import { registerUI } from "../ui";

const STATS = ["potency", "yield", "lifespan", "endurance", "maturation", "production"] as const;
type Stat = (typeof STATS)[number];

const geneName = (g: string) => String(resolvedVars(g).name ?? g.split("/").pop());

export class GeneDisk extends Item {
  override type = "/obj/item/disk/plantgene";
  gene: string | null = null;
  stat: Stat | null = null;
  value = 0;
  label() {
    return this.gene ? geneName(this.gene) : this.stat ? `${this.stat} ${this.value}` : "empty";
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`The label says: ${escapeHtml(this.label())}.`);
    return l;
  }
}

export class DnaManipulator extends Machinery {
  override type = "/obj/machinery/plantgenes";
  seed: Seed | null = null;
  disk: GeneDisk | null = null;

  override attackBy(item: Item, user: Mob) {
    if (item instanceof Seed && !this.seed) {
      if (!user.transferItemTo(item, this)) return true;
      this.seed = item;
      return true;
    }
    if (item instanceof GeneDisk && !this.disk) {
      if (!user.transferItemTo(item, this)) return true;
      this.disk = item;
      return true;
    }
    return super.attackBy(item, user);
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const s = this.seed;
    const d = this.disk;
    const opts: { id: string; name: string }[] = [];
    if (s) {
      if (d && !d.gene && !d.stat) {
        for (const g of s.genes) opts.push({ id: `extract:${g}`, name: `Extract ${geneName(g)} to disk (destroys the seed)` });
        for (const st of STATS) opts.push({ id: `extractstat:${st}`, name: `Extract ${st} ${s[st]} to disk (destroys the seed)` });
      }
      for (const g of s.genes) opts.push({ id: `remove:${g}`, name: `Remove ${geneName(g)}` });
      if (d?.gene && !s.genes.includes(d.gene)) opts.push({ id: "insert", name: `Insert ${geneName(d.gene)}` });
      if (d?.stat) opts.push({ id: "insert", name: `Set ${d.stat} to ${d.value}` });
      opts.push({ id: "ejectseed", name: `Eject ${s.name}` });
    }
    if (d) opts.push({ id: "ejectdisk", name: `Eject disk (${d.label()})` });
    if (!opts.length) return user.toChat("<span class='notice'>Insert a seed and a gene disk.</span>"), true;
    user.client?.openWindow({ id: `picker:dnamod${this.id}`, kind: "picker", title: s ? `DNA manipulator: ${s.plantname}` : "DNA manipulator", width: 380, height: 360, data: { ui: "plantgenes", action: "do", arg: "op", extra: { machine: this.id }, options: opts } });
    return true;
  }

  operate(op: string, user: Mob) {
    const s = this.seed;
    const d = this.disk;
    const eject = (i: Item) => {
      i.forceMove(this.getTurf());
      user.putInHand(i, user.activeHand);
    };
    if (op === "ejectseed" && s) {
      eject(s);
      this.seed = null;
    } else if (op === "ejectdisk" && d) {
      eject(d);
      this.disk = null;
    } else if (op.startsWith("extract:") && s && d) {
      d.gene = op.slice(8);
      d.name = `plant data disk (${d.label()})`;
      s.qdel();
      this.seed = null;
    } else if (op.startsWith("extractstat:") && s && d) {
      d.stat = op.slice(12) as Stat;
      d.value = s[d.stat];
      d.name = `plant data disk (${d.label()})`;
      s.qdel();
      this.seed = null;
    } else if (op.startsWith("remove:") && s) {
      s.genes = s.genes.filter((g) => g !== op.slice(7));
    } else if (op === "insert" && s && d) {
      if (d.gene) s.genes = [...s.genes, d.gene];
      if (d.stat) s[d.stat] = d.value;
      user.toChat(`<span class='notice'>Gene inserted into ${escapeHtml(s.name)}.</span>`);
    }
    this.attackHand(user);
  }
}

registerUI("plantgenes", (p, action, params) => {
  const m = world.get(Number(params.machine));
  if (action === "do" && m instanceof DnaManipulator && p.mob?.adjacent(m)) m.operate(String(params.op), p.mob);
});

// what the traits actually do to the produce
world.events.on("plantProduct", (prod: ReagentContainer, s: Seed) => {
  const has = (g: string) => s.genes.some((x) => x.includes(g));
  if (has("/trait/glow")) {
    prod.lightRange = Math.max(1, Math.round(s.potency / 25));
    prod.lightColor = has("/glow/red") ? "#ff3333" : has("/glow/berry") ? "#ffccff" : "#c0ffc0";
  }
  if (has("/trait/maxchem") && prod.reagents) {
    for (const r of [...prod.reagents.list]) prod.reagents.add(r.path, r.volume);
  }
  if (has("/trait/noreact") && prod.reagents) prod.reagents.noReact = true;
});

registerType("/obj/item/disk/plantgene", GeneDisk);
registerType("/obj/machinery/plantgenes", DnaManipulator);

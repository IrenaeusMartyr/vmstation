// The genetic sequence scanner (devices/scanners.dm /obj/item/sequence_scanner): scan someone to copy their gene
// sequences into its buffer, use it in hand to read one out in blocks. Tap it on a DNA console to update which genes
// it can name; the ones research hasn't discovered show only as their "Mutation #N" alias
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { registerUI } from "../ui";
import { world } from "../../engine/world";
import { Carbon } from "../mobs/human";
import { getDNA, genetics, DEFS, DNA_MUTATION_BLOCKS } from "./dna";

const e = escapeHtml;

export class SequenceScanner extends Item {
  override type = "/obj/item/sequence_scanner";
  /** The console's discovered mutations, as of the last time it was synced */
  discovered = new Set<string>();
  /** mutation id -> sequence */
  buffer: Map<string, string> | null = null;
  ready = true;
  cooldown = 200;
  override async attack(target: Mob, user: Mob) {
    const living = target as Mob & { hasTrait?(t: Trait): boolean; husked?: boolean };
    if (!living.hasTrait?.(Trait.RadImmune) && !living.hasTrait?.("baddna" as Trait) && !living.husked) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} analyzes ${e(target.name)}'s genetic sequence.</span>`, `<span class='notice'>You analyze ${e(target.name)}'s genetic sequence.</span>`);
      this.geneScan(target, user);
    } else user.visibleMessage(`<span class='notice'>${e(user.name)} failed to analyse ${e(target.name)}'s genetic sequence.</span>`, `<span class='warning'>${e(target.name)} has no readable genetic sequence!</span>`);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !target.isType("/obj/machinery/computer/scan_consolenew")) return;
    user.toChat(`<span class='notice'>${e(this.name)} database updated.</span>`);
    this.discovered = new Set(genetics.discovered);
  }
  /** gene_scan() */
  geneScan(c: Mob, user: Mob) {
    if (!(c instanceof Carbon)) return;
    this.buffer = new Map(getDNA(c).index);
    user.toChat(`<span class='notice'>Subject ${e(c.name)}'s DNA sequence has been saved to buffer.</span>`);
    for (const id of this.buffer.keys()) user.toChat(`<span class='notice'>${e(this.displayName(id))}</span>`);
  }
  /** get_display_name() */
  displayName(id: string) {
    const d = DEFS.get(id);
    if (!d) return "ERROR";
    const alias = genetics.aliases.get(id) ?? "Unknown";
    return this.discovered.has(id) ? `${d.name} (${alias})` : alias;
  }
  override attackSelf(user: Mob) {
    if (!this.buffer?.size || !this.ready) return;
    const options = [...this.buffer.keys()].map((id) => ({ id, name: this.displayName(id) }));
    user.client?.openWindow({ id: `picker:seqscan${this.id}`, kind: "picker", title: "Analyze Potential", width: 300, height: 360, data: { ui: "seqscan", action: "pick", arg: "choice", extra: { scanner: this.id }, options } });
  }
  /** display_sequence(): the chosen gene, in blocks of eight */
  showSequence(user: Mob, id: string) {
    if (!this.ready || !this.buffer || !(user.holds(this) || user.adjacent(this))) return;
    const seq = this.buffer.get(id);
    if (seq) {
      const parts: string[] = [];
      for (let i = 0; i < seq.length; i += DNA_MUTATION_BLOCKS) parts.push(seq.slice(i, i + DNA_MUTATION_BLOCKS));
      user.toChat(`<span class='boldnotice'>${e(parts.join("-"))}</span><br>`);
    }
    this.ready = false;
    this.iconState = "gene_recharging";
    this.changed();
    this.addTimer(() => {
      this.iconState = "gene";
      this.ready = true;
      this.changed();
    }, this.cooldown);
  }
}
registerUI("seqscan", (p, _action, params) => {
  const s = world.get(Number(params.scanner));
  if (p.mob && s instanceof SequenceScanner) s.showSequence(p.mob, String(params.choice));
});

registerType("/obj/item/sequence_scanner", SequenceScanner);

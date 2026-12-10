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
import { addFingerprint } from "../forensics";
import { Carbon } from "../mobs/human";
import { getDNA, hasDNA, DNA_MUTATION_BLOCKS } from "./dna";
import { getInitializedMutation, discoveredMutations } from "./mutation";

const e = escapeHtml;

export class SequenceScanner extends Item {
  /** attack_self_tk() */
  override attackSelfTk(_user: Mob) {}
  override type = "/obj/item/sequence_scanner";
  /** The console's discovered mutations, as of the last time it was synced */
  discovered = new Set<string>();
  /** mutation id -> sequence */
  buffer: Map<string, string> | null = null;
  ready = true;
  cooldown = 200;
  override async attack(target: Mob, user: Mob) {
    addFingerprint(this, user);
    const living = target as Mob & { hasTrait?(t: Trait): boolean };
    // no scanning if its a husk or DNA-less Species
    if (!living.hasTrait?.(Trait.RadImmune) && !living.hasTrait?.(Trait.BadDna)) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} analyzes ${e(target.name)}'s genetic sequence.</span>`, `<span class='notice'>You analyze ${e(target.name)}'s genetic sequence.</span>`);
      this.geneScan(target, user);
    } else user.visibleMessage(`<span class='notice'>${e(user.name)} failed to analyse ${e(target.name)}'s genetic sequence.</span>`, `<span class='warning'>${e(target.name)} has no readable genetic sequence!</span>`);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !target.isType("/obj/machinery/computer/scan_consolenew")) return;
    user.toChat(`<span class='notice'>${e(this.name)} database updated.</span>`);
    this.discovered = discoveredMutations;
  }
  /** gene_scan() */
  geneScan(c: Mob, user: Mob) {
    if (!(c instanceof Carbon) || !hasDNA(c)) return;
    // The subject's own index, as the original keeps the list itself
    this.buffer = getDNA(c).mutationIndex;
    user.toChat(`<span class='notice'>Subject ${e(c.name)}'s DNA sequence has been saved to buffer.</span>`);
    for (const id of this.buffer.keys()) user.toChat(`<span class='notice'>${e(this.displayName(id))}</span>`);
  }
  /** get_display_name() */
  displayName(id: string) {
    const HM = getInitializedMutation(id);
    if (!HM) return "ERROR";
    return this.discovered.has(id) ? `${HM.name} (${HM.alias})` : HM.alias;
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
